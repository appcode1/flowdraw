// DocSession: the per-tab document model (buffer, dirty, saving, auto-save, outside changes, merge,
// conflict state). This is flowdraw's own replacement for Orca's `orca.document.session` + buffer
// host; its semantics follow the Orca Excalidraw plugin's scene-sync.js / picture-sync.js design.
import {
  baseName,
  contentEquals,
  contentKindOf,
  decodeImageScene,
  decodeScene,
  encodeScene,
  formatOfPath,
  isSceneError,
  isScene,
  mergeScenes,
  type ContentKind,
  type DecodedScene,
  type FileContent,
  type Scene,
  type SceneFormat,
  type Serializer
} from '@flowdraw/core'
import type { HostBridge, ReadResult, Snapshot, WriteResult } from '../host/types'

export const EDIT_DEBOUNCE_MS = 250
export const FAILURE_RETRY_MS = 5000

export type DocUiState = 'ready' | 'error' | 'conflict' | 'deleted'
export type ToastKind = 'info' | 'success' | 'error'

export interface ConflictInfo {
  content: FileContent
  snapshot: Snapshot
  outside: DecodedScene
}

export interface PictureHook {
  attach(session: DocSession): void
  settleSave(): Promise<void>
  schedule(): void
  dispose(): void
}

export interface DocSessionOptions {
  id: string
  path: string | null
  format: SceneFormat
  initial: DecodedScene
  initialContent: FileContent | null
  snapshot: Snapshot | null
  host: HostBridge
  serialize: Serializer
  getAutoSave: () => { enabled: boolean; delayMs: number }
  toast?: (message: string, kind?: ToastKind) => void
  onUpdate: () => void
  now?: () => number
}

function normalizeContent(content: FileContent, kind: ContentKind): FileContent {
  if (content.kind === kind) return content
  if (kind === 'text') {
    return { kind: 'text', text: new TextDecoder().decode((content as { kind: 'bytes'; bytes: Uint8Array }).bytes) }
  }
  const bytes = content.kind === 'bytes' ? content.bytes : new TextEncoder().encode(content.text)
  return { kind: 'bytes', bytes }
}

export class DocSession {
  readonly id: string
  path: string | null
  format: SceneFormat
  value: Scene
  buffer: FileContent | null = null
  disk: { snapshot: Snapshot } | null = null
  diskBuffer: FileContent | null = null
  base: DecodedScene | null = null
  dirty = false
  state: DocUiState = 'ready'
  error: string | null = null
  conflict: ConflictInfo | null = null
  failure: string | null = null
  saving = false
  picture: PictureHook | null = null
  timing = { encodeMs: 0, decodeMs: 0 }
  view: { scrollX: number; scrollY: number; zoom: number } | null = null
  changeCounter = 0
  mountKey = 0

  private pendingCommit = false
  private commitTimer: ReturnType<typeof setTimeout> | null = null
  private commitInFlight: Promise<void> | null = null
  private saveChain: Promise<void> = Promise.resolve()
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null
  private failureRetryTimer: ReturnType<typeof setTimeout> | null = null
  private failureRetried = false
  private disposed = false
  private readonly replaceListeners = new Set<(scene: Scene) => void>()
  private readonly host: HostBridge
  private readonly serialize: Serializer
  private readonly getAutoSave: () => { enabled: boolean; delayMs: number }
  private readonly now: () => number
  private readonly toastFn: (message: string, kind?: ToastKind) => void
  private readonly onUpdate: () => void

  constructor(options: DocSessionOptions) {
    this.id = options.id
    this.path = options.path
    this.format = options.format
    this.host = options.host
    this.serialize = options.serialize
    this.getAutoSave = options.getAutoSave
    this.now = options.now ?? (() => Date.now())
    this.toastFn = options.toast ?? (() => {})
    this.onUpdate = options.onUpdate
    this.base = options.initial
    this.buffer = options.initialContent
    this.diskBuffer = options.initialContent
    this.disk = options.snapshot ? { snapshot: options.snapshot } : null
    if (isSceneError(options.initial)) {
      this.state = 'error'
      this.error = options.initial.error
      this.value = { format: options.format, elements: [], appState: {}, files: {} }
    } else {
      this.state = 'ready'
      this.value = options.initial
    }
  }

  // ---------------------------------------------------------------- events

  onReplace(cb: (scene: Scene) => void): () => void {
    this.replaceListeners.add(cb)
    return () => this.replaceListeners.delete(cb)
  }

  private emitReplace(scene: Scene): void {
    for (const cb of this.replaceListeners) cb(scene)
  }

  private toast(message: string, kind: ToastKind = 'info'): void {
    this.toastFn(message, kind)
  }

  isReadOnly(): boolean {
    return this.state === 'error'
  }

  get isUntitled(): boolean {
    return this.path === null
  }

  // ---------------------------------------------------------------- editing

  /** Called by the canvas when the saved part of the scene changed (never for a fresh load). */
  change(scene: Scene): void {
    if (this.disposed || this.state === 'error') return
    this.value = scene
    this.changeCounter += 1
    this.pendingCommit = true
    this.failureRetried = false
    if (this.commitTimer !== null) clearTimeout(this.commitTimer)
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null
      void this.commitNow()
    }, EDIT_DEBOUNCE_MS)
    if (!this.dirty) {
      this.dirty = true
      this.onUpdate()
    }
  }

  /** Encodes the current scene into the buffer now (debounce bypassed). */
  commitNow(): Promise<void> {
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    if (this.commitInFlight) {
      return this.commitInFlight.then(() => (this.pendingCommit && !this.disposed ? this.commitNow() : undefined))
    }
    if (!this.pendingCommit || this.disposed) return Promise.resolve()
    const run = async () => {
      while (this.pendingCommit && !this.disposed) {
        this.pendingCommit = false
        const scene = this.value
        let encoded: FileContent
        try {
          encoded = this.encode(scene)
        } catch (error) {
          this.toast(`Couldn't prepare the drawing: ${(error as Error).message}`, 'error')
          return
        }
        this.buffer = encoded
        this.recomputeDirty()
        this.onUpdate()
        if (this.dirty) this.scheduleAutoSave()
      }
    }
    this.commitInFlight = run().finally(() => {
      this.commitInFlight = null
    })
    return this.commitInFlight
  }

  private encode(scene: Scene): FileContent {
    const started = this.now()
    try {
      return encodeScene(scene, this.serialize)
    } finally {
      this.timing.encodeMs = this.now() - started
    }
  }

  private decode(content: FileContent): DecodedScene {
    const started = this.now()
    let normalized: FileContent
    try {
      normalized = normalizeContent(content, contentKindOf(this.format))
    } catch {
      normalized = content
    }
    let decoded: DecodedScene
    try {
      if (this.format === 'svg' || this.format === 'png') {
        decoded = decodeImageScene(normalized)
      } else {
        const text = normalized.kind === 'text' ? normalized.text : new TextDecoder().decode(normalized.bytes)
        decoded = decodeScene(text, { markdown: this.format === 'markdown' })
      }
    } catch (error) {
      decoded = { format: this.format, error: (error as Error).message }
    }
    this.timing.decodeMs = this.now() - started
    if (isScene(decoded) && decoded.format !== this.format && this.format !== 'markdown') {
      decoded = { ...decoded, format: this.format }
    }
    return decoded
  }

  private recomputeDirty(): void {
    const uncommitted = this.pendingCommit || this.commitTimer !== null
    if (this.path === null) {
      this.dirty = this.changeCounter > 0 || uncommitted
      return
    }
    this.dirty = uncommitted || (this.buffer !== null && (this.diskBuffer === null || !contentEquals(this.buffer, this.diskBuffer)))
  }

  // ---------------------------------------------------------------- auto-save

  /** Re-arms auto-save for a dirty document (e.g. after the setting was switched on). */
  rearmAutoSave(): void {
    if (this.dirty && this.state === 'ready' && this.path !== null) this.scheduleAutoSave()
  }

  private scheduleAutoSave(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer)
      this.autoSaveTimer = null
    }
    const cfg = this.getAutoSave()
    if (!cfg.enabled || !this.dirty || this.path === null || this.state !== 'ready' || this.disposed) return
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null
      if (this.dirty && this.state === 'ready' && this.path !== null && !this.disposed) void this.save()
    }, cfg.delayMs)
  }

  private clearAutoSave(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer)
      this.autoSaveTimer = null
    }
  }

  private armFailureRetry(): void {
    if (this.failureRetried) return
    this.failureRetried = true
    if (this.failureRetryTimer !== null) clearTimeout(this.failureRetryTimer)
    this.failureRetryTimer = setTimeout(() => {
      this.failureRetryTimer = null
      if (this.dirty && this.state === 'ready' && this.path !== null && !this.disposed) void this.save()
    }, FAILURE_RETRY_MS)
  }

  private clearFailureRetry(): void {
    if (this.failureRetryTimer !== null) {
      clearTimeout(this.failureRetryTimer)
      this.failureRetryTimer = null
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.saveChain.then(fn, fn)
    this.saveChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  // ---------------------------------------------------------------- saving

  /** Saves to the bound path. Untitled documents are handled by the controller (Save As). */
  async save({ force = false } = {}): Promise<boolean> {
    if (this.disposed || this.state === 'error') return false
    if (this.state === 'conflict') return this.resolveConflict('keepMine')
    if (this.path === null) return false
    if (!this.dirty && !force && this.state !== 'deleted') return true
    return this.enqueue(async () => {
      if (this.disposed || this.state === 'error' || this.state === 'conflict' || this.path === null) return false
      if (this.picture) await this.picture.settleSave()
      await this.commitNow()
      if (!this.dirty && !force && this.state !== 'deleted') return true
      const sent = this.buffer
      if (sent === null) return false
      const expected = this.state === 'deleted' ? null : this.disk?.snapshot ?? null
      this.saving = true
      this.onUpdate()
      let result: WriteResult
      try {
        result = await this.host.write(this.path, sent, expected)
      } catch (error) {
        result = { ok: false, reason: 'io', message: (error as Error).message }
      } finally {
        this.saving = false
      }
      if (result.ok) {
        this.afterWriteSuccess(sent, result.snapshot)
        return true
      }
      if (result.reason === 'changed-on-disk') {
        await this.handleOutsideChange()
        return !this.dirty
      }
      this.failure = result.message || result.reason
      this.onUpdate()
      this.toast(`Couldn't save ${baseName(this.path)}: ${this.failure}`, 'error')
      this.armFailureRetry()
      return false
    })
  }

  private afterWriteSuccess(sent: FileContent, snapshot: Snapshot): void {
    this.disk = { snapshot }
    this.diskBuffer = sent
    const base = this.decode(sent)
    if (isScene(base)) this.base = base
    this.state = 'ready'
    this.error = null
    this.conflict = null
    this.failure = null
    this.failureRetried = false
    this.clearFailureRetry()
    this.recomputeDirty()
    this.onUpdate()
    if (this.dirty) this.scheduleAutoSave()
  }

  /**
   * Saves As to `targetPath`. When the extension implies another format, `prepareConvert` builds
   * the converted scene (see doc/convert.ts); the tab rebinds to the new path/format only on success.
   */
  async saveAsTo(
    targetPath: string,
    prepareConvert: (scene: Scene, from: SceneFormat, to: SceneFormat) => Promise<Scene> | Scene
  ): Promise<boolean> {
    const targetFormat = formatOfPath(targetPath)
    if (!targetFormat) {
      this.toast('Unsupported file type', 'error')
      return false
    }
    return this.enqueue(async () => {
      if (this.disposed) return false
      const converting = targetFormat !== this.format
      if (this.picture && !converting) await this.picture.settleSave()
      await this.commitNow()
      let targetScene = this.value
      let targetBuffer: FileContent
      if (converting) {
        try {
          targetScene = await prepareConvert(this.value, this.format, targetFormat)
          targetBuffer = this.encode(targetScene)
        } catch (error) {
          this.toast(`Couldn't convert the drawing: ${(error as Error).message}`, 'error')
          return false
        }
      } else {
        targetBuffer = this.buffer ?? this.encode(targetScene)
      }
      this.saving = true
      this.onUpdate()
      let result: WriteResult
      try {
        result = await this.host.write(targetPath, targetBuffer, null)
      } catch (error) {
        result = { ok: false, reason: 'io', message: (error as Error).message }
      } finally {
        this.saving = false
      }
      if (!result.ok) {
        this.toast(`Couldn't save ${baseName(targetPath)}: ${result.message}`, 'error')
        this.onUpdate()
        return false
      }
      this.path = targetPath
      this.format = targetFormat
      this.value = targetScene
      this.buffer = targetBuffer
      this.afterWriteSuccess(targetBuffer, result.snapshot)
      this.picture?.schedule()
      return true
    })
  }

  /** Same-format rename done by the controller: the file moved, state and dirty flag stay. */
  adoptMovedPath(newPath: string, snapshot: Snapshot): void {
    this.path = newPath
    this.disk = { snapshot }
    this.onUpdate()
  }

  /**
   * After an in-app rename that changes the format, the file at `newPath` still holds the old
   * format's bytes. The scene is converted in memory and the tab is marked dirty so the next save
   * (auto-save) writes the target format; an image target gets its picture drawn first.
   */
  adoptConverted(newPath: string, converted: Scene, snapshot: Snapshot): void {
    this.path = newPath
    this.format = converted.format
    this.value = converted
    this.base = converted
    this.disk = { snapshot }
    this.diskBuffer = null // forces dirty: the file on disk is still in the old format
    this.buffer = this.encode(converted)
    this.state = 'ready'
    this.error = null
    this.conflict = null
    this.failure = null
    this.recomputeDirty()
    this.onUpdate()
    if (this.dirty) this.scheduleAutoSave()
    if (converted.stale) this.picture?.schedule()
  }

  // ---------------------------------------------------------------- outside changes

  private async readLatest(): Promise<
    { ok: true; decoded: DecodedScene; content: FileContent; snapshot: Snapshot } | { ok: false; notFound?: boolean; message?: string }
  > {
    if (this.path === null) return { ok: false, notFound: true }
    let read: ReadResult
    try {
      read = await this.host.read(this.path, contentKindOf(this.format))
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    }
    if (!read.ok) return { ok: false, notFound: read.reason === 'not-found', message: read.message }
    return { ok: true, decoded: this.decode(read.content), content: read.content, snapshot: read.snapshot }
  }

  /** Handles a watcher event for this document's path (or a write race, via known content). */
  async handleOutsideChange(known?: { content: FileContent; snapshot: Snapshot }): Promise<void> {
    if (this.disposed || this.path === null) return
    let content: FileContent
    let snapshot: Snapshot
    if (known) {
      content = known.content
      snapshot = known.snapshot
    } else {
      let read: ReadResult
      try {
        read = await this.host.read(this.path, contentKindOf(this.format))
      } catch (error) {
        this.toast(`Couldn't read ${baseName(this.path)}: ${(error as Error).message}`, 'error')
        return
      }
      if (!read.ok) {
        if (read.reason === 'not-found') this.enterDeleted()
        return
      }
      content = read.content
      snapshot = read.snapshot
    }
    if (this.disk && snapshot.hash === this.disk.snapshot.hash && snapshot.size === this.disk.snapshot.size) {
      return // nothing actually changed for us
    }
    const outside = this.decode(content)
    if (this.state === 'error') {
      if (isScene(outside)) {
        this.adoptOutside(outside, content, snapshot)
        this.toast('Reloaded from disk', 'success')
      }
      return
    }
    if (this.state === 'conflict') {
      this.conflict = { content, snapshot, outside }
      this.onUpdate()
      return
    }
    await this.commitNow()
    if (!this.dirty && this.state !== 'deleted') {
      this.adoptOutside(outside, content, snapshot)
      this.toast(isSceneError(outside) ? 'The file on disk can no longer be read' : 'Reloaded from disk', isSceneError(outside) ? 'error' : 'info')
      return
    }
    if (this.format === 'png' || isSceneError(outside) || !this.base || isSceneError(this.base)) {
      this.enterConflict(outside, content, snapshot)
      return
    }
    const merged = mergeScenes(this.base, outside, this.value)
    if (isSceneError(merged)) {
      this.enterConflict(outside, content, snapshot)
      return
    }
    let newBuffer: FileContent
    try {
      newBuffer = this.encode(merged)
    } catch (error) {
      this.toast(`Couldn't prepare the merged drawing: ${(error as Error).message}`, 'error')
      this.enterConflict(outside, content, snapshot)
      return
    }
    this.disk = { snapshot }
    this.diskBuffer = content
    this.base = outside
    this.value = merged
    this.buffer = newBuffer
    this.pendingCommit = false
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    this.state = 'ready'
    this.error = null
    this.failure = null
    this.recomputeDirty()
    this.onUpdate()
    this.emitReplace(merged)
    if (merged.stale) this.picture?.schedule()
    this.toast(this.dirty ? 'Merged changes from disk' : 'Reloaded from disk', this.dirty ? 'info' : 'success')
    if (this.dirty) this.scheduleAutoSave()
  }

  private adoptOutside(outside: DecodedScene, content: FileContent, snapshot: Snapshot): void {
    this.clearAutoSave()
    this.disk = { snapshot }
    this.diskBuffer = content
    this.pendingCommit = false
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    this.conflict = null
    this.failure = null
    this.failureRetried = false
    this.clearFailureRetry()
    if (isSceneError(outside)) {
      this.state = 'error'
      this.error = outside.error
      this.base = outside
      this.buffer = content
      this.dirty = false
      this.onUpdate()
      return
    }
    this.state = 'ready'
    this.error = null
    this.base = outside
    this.value = outside
    this.buffer = content
    this.recomputeDirty()
    this.onUpdate()
    this.emitReplace(outside)
    if (outside.stale) this.picture?.schedule()
    if (this.dirty) this.scheduleAutoSave()
  }

  private enterConflict(outside: DecodedScene, content: FileContent, snapshot: Snapshot): void {
    this.clearAutoSave()
    this.state = 'conflict'
    this.conflict = { content, snapshot, outside }
    this.onUpdate()
  }

  private enterDeleted(): void {
    this.clearAutoSave()
    this.state = 'deleted'
    this.conflict = null
    this.onUpdate()
  }

  /** Conflict resolution: keep my buffer (overwrite disk if it still matches the conflict snapshot),"use disk version". */
  async resolveConflict(action: 'keepMine' | 'useDisk'): Promise<boolean> {
    if (this.disposed) return false
    if (action === 'useDisk') {
      const latest = await this.readLatest()
      if (!latest.ok) {
        if (latest.notFound) {
          this.enterDeleted()
        } else {
          this.toast(`Couldn't read the file: ${latest.message ?? 'unknown error'}`, 'error')
        }
        return false
      }
      this.adoptOutside(latest.decoded, latest.content, latest.snapshot)
      if (isSceneError(latest.decoded)) {
        this.toast('The file on disk can no longer be read', 'error')
      } else {
        this.toast('Loaded version from disk', 'info')
      }
      return true
    }
    if (this.state !== 'conflict' || this.path === null) return false
    return this.enqueue(async () => {
      if (this.state !== 'conflict' || this.path === null) return false
      const conflict = this.conflict
      if (this.picture) await this.picture.settleSave()
      await this.commitNow()
      const sent = this.buffer
      if (sent === null || conflict === null) return false
      this.saving = true
      this.onUpdate()
      let result: WriteResult
      try {
        result = await this.host.write(this.path, sent, conflict.snapshot)
      } catch (error) {
        result = { ok: false, reason: 'io', message: (error as Error).message }
      } finally {
        this.saving = false
      }
      if (result.ok) {
        this.afterWriteSuccess(sent, result.snapshot)
        this.toast('Kept your version', 'success')
        return true
      }
      if (result.reason === 'changed-on-disk') {
        await this.handleOutsideChange()
        return false
      }
      this.toast(`Couldn't save ${baseName(this.path)}: ${result.message}`, 'error')
      this.onUpdate()
      return false
    })
  }

  /** Discards local edits and loads the file from disk (command: Revert File from Disk). */
  async revertFromDisk(): Promise<boolean> {
    if (this.disposed || this.path === null) return false
    const latest = await this.readLatest()
    if (!latest.ok) {
      if (latest.notFound) this.enterDeleted()
      else this.toast(`Couldn't read the file: ${latest.message ?? 'unknown error'}`, 'error')
      return false
    }
    this.adoptOutside(latest.decoded, latest.content, latest.snapshot)
    return true
  }

  /** Re-checks the error state (Try again in the error panel). */
  async retry(): Promise<void> {
    if (this.path === null) return
    const latest = await this.readLatest()
    if (!latest.ok) {
      if (latest.notFound) this.enterDeleted()
      return
    }
    if (isSceneError(latest.decoded)) {
      this.error = latest.decoded.error
      this.onUpdate()
      return
    }
    this.adoptOutside(latest.decoded, latest.content, latest.snapshot)
    this.toast('Reloaded from disk', 'success')
  }

  dispose(): void {
    this.disposed = true
    this.clearAutoSave()
    this.clearFailureRetry()
    if (this.commitTimer !== null) {
      clearTimeout(this.commitTimer)
      this.commitTimer = null
    }
    this.picture?.dispose()
    this.replaceListeners.clear()
  }
}
