// Test helpers: an in-memory HostBridge plus session factory helpers. No React, no Tauri, no DOM.
import {
  decodeImageScene,
  decodeScene,
  isSceneError,
  type ContentKind,
  type DecodedScene,
  type FileContent,
  type SceneFormat,
  type Serializer
} from '@flowdraw/core'
import { encodeContent, fnv1a, type FsChangeBatch, type HostBridge, type ReadResult, type Snapshot, type WriteResult } from '../src/host/types'
import { DocSession, type ToastKind } from '../src/doc/session'

export const serialize: Serializer = ({ elements, appState, files }) =>
  JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'local',
    elements: elements.filter((e: any) => !e.isDeleted),
    appState,
    files
  })

export const element = (id: string, version: number, versionNonce: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'rectangle',
  version,
  versionNonce,
  ...extra
})

export const sceneJson = (elements: unknown[], appState: Record<string, unknown> = {}, source = 'https://excalidraw.com') =>
  JSON.stringify({ type: 'excalidraw', version: 2, source, elements, appState, files: {} })

export function makeSnapshot(content: FileContent, mtimeMs = Date.now()): Snapshot {
  const bytes = encodeContent(content)
  return { mtimeMs, size: bytes.length, hash: fnv1a(bytes) }
}

export class TestHost implements HostBridge {
  readonly kind = 'memory' as const
  readonly platform = 'windows' as const
  readonly locale = 'en-US'
  files = new Map<string, { content: FileContent; snapshot: Snapshot }>()
  writes: Array<{ path: string; content: FileContent; expected: Snapshot | null }> = []
  readCalls = 0
  writeQueue: Array<() => Promise<WriteResult>> = []
  failNextWrite: WriteResult | null = null
  private fsListeners = new Set<(batch: FsChangeBatch) => void>()
  private mtime = 1_700_000_000_000

  put(path: string, content: FileContent): Snapshot {
    const snapshot = makeSnapshot(content, ++this.mtime)
    this.files.set(path, { content, snapshot })
    return snapshot
  }

  async read(path: string, kind: ContentKind): Promise<ReadResult> {
    this.readCalls += 1
    const entry = this.files.get(path)
    if (!entry) return { ok: false, reason: 'not-found', message: 'File not found' }
    if (entry.content.kind === kind) return { ok: true, content: entry.content, snapshot: entry.snapshot }
    if (kind === 'text' && entry.content.kind === 'bytes') {
      return { ok: true, content: { kind: 'text', text: new TextDecoder().decode(entry.content.bytes) }, snapshot: entry.snapshot }
    }
    const bytes = entry.content.kind === 'bytes' ? entry.content.bytes : new TextEncoder().encode(entry.content.text)
    return { ok: true, content: { kind: 'bytes', bytes }, snapshot: entry.snapshot }
  }

  private async doWrite(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult> {
    const existing = this.files.get(path)
    if (expected) {
      if (!existing || existing.snapshot.hash !== expected.hash || existing.snapshot.size !== expected.size) {
        return { ok: false, reason: 'changed-on-disk', message: 'The file changed on disk' }
      }
    }
    const snapshot = makeSnapshot(content, ++this.mtime)
    this.files.set(path, { content, snapshot })
    this.writes.push({ path, content, expected })
    return { ok: true, snapshot }
  }

  async write(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult> {
    const queued = this.writeQueue.shift()
    if (queued) return queued()
    if (this.failNextWrite) {
      const result = this.failNextWrite
      this.failNextWrite = null
      return result
    }
    return this.doWrite(path, content, expected)
  }

  /** Write made by another program (no snapshot guard, no own-write suppression). */
  outsideWrite(path: string, content: FileContent): Snapshot {
    return this.put(path, content)
  }

  outsideDelete(path: string): void {
    this.files.delete(path)
  }

  text(path: string): string {
    const content = this.files.get(path)?.content
    if (!content || content.kind !== 'text') throw new Error(`no text at ${path}`)
    return content.text
  }

  json(path: string): any {
    return JSON.parse(this.text(path))
  }

  async rename(from: string, to: string): Promise<WriteResult> {
    const entry = this.files.get(from)
    if (!entry) return { ok: false, reason: 'not-found', message: 'File not found' }
    if (this.files.has(to)) return { ok: false, reason: 'exists', message: 'A file with that name already exists' }
    this.files.delete(from)
    this.files.set(to, entry)
    return { ok: true, snapshot: entry.snapshot }
  }

  async moveToTrash(path: string) {
    if (!this.files.delete(path)) return { ok: false as const, message: 'File not found' }
    return { ok: true as const }
  }

  async stat(path: string) {
    const entry = this.files.get(path)
    if (entry) return { exists: true, isDir: false, snapshot: entry.snapshot }
    for (const p of this.files.keys()) if (p.startsWith(`${path}/`)) return { exists: true, isDir: true }
    return { exists: false }
  }

  emitFs(batch: FsChangeBatch): void {
    for (const cb of this.fsListeners) cb(batch)
  }

  // unused by session tests
  async addWorkspace(root: string) {
    return { ok: true as const, root }
  }
  async listDrawings() {
    return []
  }
  async pickFolder() {
    return null
  }
  async openFilesDialog() {
    return []
  }
  async saveAsDialog() {
    return null
  }
  async reveal() {}
  async openExternal() {
    return false
  }
  async kvLoad() {
    return null
  }
  async kvSave() {}
  async initialPaths() {
    return []
  }
  async closeWindow() {}
  onFsChanged(cb: (batch: FsChangeBatch) => void) {
    this.fsListeners.add(cb)
    return () => this.fsListeners.delete(cb)
  }
  onOpenPaths() {
    return () => {}
  }
  onCloseRequested() {
    return () => {}
  }
}

export interface OpenOptions {
  path?: string | null
  format?: SceneFormat
  autoSave?: { enabled: boolean; delayMs: number }
  content?: FileContent
  serialize?: Serializer
}

export function decodeForFormat(format: SceneFormat, content: FileContent): DecodedScene {
  if (format === 'svg' || format === 'png') return decodeImageScene(content)
  const text = content.kind === 'text' ? content.text : new TextDecoder().decode(content.bytes)
  return decodeScene(text, { markdown: format === 'markdown' })
}

export function openTestSession(host: TestHost, opts: OpenOptions = {}) {
  const format = opts.format ?? 'json'
  const path = opts.path === undefined ? '/w/a.excalidraw' : opts.path
  const content = opts.content ?? { kind: 'text' as const, text: sceneJson([]) }
  const snapshot = path ? host.put(path, content) : null
  const decoded = decodeForFormat(format, content)
  const toasts: Array<{ message: string; kind: ToastKind }> = []
  let autoSave = opts.autoSave ?? { enabled: false, delayMs: 1000 }
  let updates = 0
  const replaced: DecodedScene[] = []
  const session = new DocSession({
    id: 'tab-1',
    path,
    format,
    initial: decoded,
    initialContent: path ? content : null,
    snapshot,
    host,
    serialize: opts.serialize ?? serialize,
    getAutoSave: () => autoSave,
    toast: (message, kind) => toasts.push({ message, kind: kind ?? 'info' }),
    onUpdate: () => {
      updates += 1
    },
    now: () => Date.now()
  })
  session.onReplace((scene) => replaced.push(scene))
  return {
    session,
    host,
    toasts,
    replaced,
    setAutoSave(next: { enabled: boolean; delayMs: number }) {
      autoSave = next
    },
    get updates() {
      return updates
    }
  }
}

export const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function flushMicrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve()
}

export { isSceneError }
