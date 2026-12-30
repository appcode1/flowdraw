// Keeps the picture of an `.excalidraw.svg` or `.excalidraw.png` drawing in step with its scene.
// Direct port of the Orca Excalidraw plugin's build/src/picture-sync.js (MIT): the session's encode
// is synchronous, so an edit saves its scene at once inside the last picture (the scene is then
// `stale`); this draws the picture again once the canvas is idle, and sends it. During a save it may
// finish the picture within the save's budget.
import type { Scene } from '@flowdraw/core'
import type { DocSession, PictureHook } from './session'

/** How long a save may take here, timed inside the host's 1 s save window. */
export const FLUSH_BUDGET_MS = 800
export const IDLE_MS = 300
// The host's part of saving one edit: IPC, writing the file, answering.
export const HOST_MS = 100

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)))

export type PictureRender = (scene: Scene) => Promise<string | Uint8Array>

export interface PictureSyncOptions {
  render: PictureRender
  onError: (error: Error) => void
  idleMs?: number
  budgetMs?: number
  hostMs?: number
  now?: () => number
}

export class PictureSync implements PictureHook {
  private doc: DocSession | null = null
  private replaced: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private drawing: Promise<void> | null = null
  // Why: a scene that failed to draw is not retried until it changes, so a save shows one error.
  private failed: Scene | null = null
  // A picture drawn during a save waits for it, so only the save decides whether it is sent then.
  private saving = 0
  private held: { scene: Scene; image: string | Uint8Array } | null = null
  private disposed = false
  private readonly render: PictureRender
  private readonly onError: (error: Error) => void
  private readonly idleMs: number
  private readonly budgetMs: number
  private readonly hostMs: number
  private readonly now: () => number

  constructor(options: PictureSyncOptions) {
    this.render = options.render
    this.onError = options.onError
    this.idleMs = options.idleMs ?? IDLE_MS
    this.budgetMs = options.budgetMs ?? FLUSH_BUDGET_MS
    this.hostMs = options.hostMs ?? HOST_MS
    this.now = options.now ?? (() => performance.now())
  }

  private get current(): DocSession {
    return this.doc as DocSession
  }

  private needsDrawing(scene: Scene): boolean {
    const doc = this.doc
    if (this.disposed || !doc) return false
    if (doc.format !== 'svg' && doc.format !== 'png') return false
    return scene.stale === true && scene !== this.failed && scene !== this.held?.scene && !doc.isReadOnly()
  }

  private apply(scene: Scene, image: string | Uint8Array): void {
    const doc = this.doc
    if (!doc || this.disposed || doc.value !== scene) return
    if (doc.state === 'conflict' || doc.state === 'deleted') return
    if (this.saving > 0) {
      this.held = { scene, image }
      return
    }
    doc.change({ ...scene, image, stale: false })
  }

  private draw(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.drawing) return this.drawing
    const doc = this.doc
    if (!doc) return Promise.resolve()
    const scene = doc.value
    if (!this.needsDrawing(scene)) return Promise.resolve()
    this.drawing = Promise.resolve()
      .then(() => this.render(scene))
      .then(
        (image) => this.apply(scene, image),
        (error) => {
          this.failed = scene
          this.onError(error instanceof Error ? error : new Error(String(error)))
        }
      )
      .finally(() => {
        this.drawing = null
        if (this.timer === null && this.doc && this.needsDrawing(this.doc.value)) {
          this.schedule()
        }
      })
    return this.drawing
  }

  schedule(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.disposed || !this.doc) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.draw()
    }, this.idleMs)
  }

  /** Draws the newest scene now, and sends it too if that still fits in the save's time. */
  async settleSave(): Promise<void> {
    const started = this.now()
    const doc = this.doc
    if (!doc || !this.needsDrawing(doc.value) || doc.isReadOnly()) return
    // Why counted: past the save's deadline the save would be late, though the scene it holds is current.
    const left = () => this.budgetMs - (this.now() - started) - (doc.timing.encodeMs + doc.timing.decodeMs + this.hostMs)
    this.saving += 1
    try {
      // The save begins by committing the new scene in the old picture.
      await doc.commitNow()
      if (left() <= 0) return
      // Why not drawn alongside: drawing a large scene slows that commit, and the picture would not fit.
      const drawn = (async () => {
        await this.draw()
        await this.draw() // the drawing under way may have been of an older scene
      })()
      if (left() > 0) await Promise.race([drawn, delay(left())])
      if (this.held && this.held.scene === doc.value && left() >= 0) {
        const { scene, image } = this.held
        this.held = null
        doc.change({ ...scene, image, stale: false })
        await doc.commitNow()
      }
    } finally {
      this.saving -= 1
      // A picture the save left out is sent after it, marking the tab changed again.
      if (this.saving === 0 && this.held) {
        const { scene, image } = this.held
        this.held = null
        this.apply(scene, image)
      }
    }
  }

  attach(session: DocSession): void {
    this.doc = session
    this.replaced = session.onReplace(() => {
      this.failed = null
      if (this.needsDrawing(session.value)) this.schedule()
    })
    // A file renamed from another format opens without its picture; draw it once open.
    if (this.needsDrawing(session.value)) this.schedule()
  }

  dispose(): void {
    this.disposed = true
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.replaced?.()
    this.replaced = null
    this.doc = null
  }
}
