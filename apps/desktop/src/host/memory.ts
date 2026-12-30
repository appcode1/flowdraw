// In-browser / test implementation of HostBridge: a virtual file system seeded with demo drawings,
// persisted to localStorage when available. It gives the web build (`pnpm dev`) a fully working app
// and lets session tests drive outside changes (externalWrite / externalDelete).
import { baseName, dirName, formatOfPath, joinPath, type ContentKind } from '@flowdraw/core'
import {
  encodeContent,
  fnv1a,
  hashContent,
  type FsChangeBatch,
  type FsEvent,
  type HostBridge,
  type ReadResult,
  type SaveAsRequest,
  type Snapshot,
  type StatResult,
  type StoreName,
  type TreeEntry,
  type Unsubscribe,
  type WriteResult,
  type FileContent
} from './types'
import { DEMO_ROOT, seedDemoFiles } from './seed'

type Entry = { content: FileContent; snapshot: Snapshot }

const STORAGE_KEY = 'flowdraw:memfs'

function serializeEntry(content: FileContent): { kind: 'text'; text: string } | { kind: 'bytes'; bytes: number[] } {
  return content.kind === 'text' ? { kind: 'text', text: content.text } : { kind: 'bytes', bytes: Array.from(content.bytes) }
}
function deserializeEntry(raw: any): FileContent {
  return raw.kind === 'text' ? { kind: 'text', text: String(raw.text) } : { kind: 'bytes', bytes: Uint8Array.from(raw.bytes ?? []) }
}

export class MemoryHost implements HostBridge {
  readonly kind = 'memory' as const
  readonly platform = 'web' as const
  readonly locale = typeof navigator !== 'undefined' ? navigator.language : 'en-US'

  private files = new Map<string, Entry>()
  private roots = new Set<string>()
  private kv = new Map<string, unknown>()
  private fsListeners = new Set<(batch: FsChangeBatch) => void>()
  private openPathsListeners = new Set<(paths: string[]) => void>()
  private closeListeners = new Set<() => void>()
  private openDialogCursor = 0

  constructor() {
    const loaded = this.loadFromStorage()
    if (loaded) {
      this.files = loaded
    } else {
      this.resetDemo()
    }
    if (typeof window !== 'undefined') {
      ;(window as any).__flowdraw_host = this
    }
  }

  /** Restores the demo files (used by "Reset demo workspace" in browser mode and tests). */
  resetDemo(): void {
    this.files.clear()
    for (const [path, content] of seedDemoFiles()) {
      this.files.set(path, { content, snapshot: this.makeSnapshot(content) })
    }
    this.persist()
  }

  private makeSnapshot(content: FileContent): Snapshot {
    const bytes = encodeContent(content)
    return { mtimeMs: Date.now(), size: bytes.length, hash: fnv1a(bytes) }
  }

  private persist(): void {
    try {
      if (typeof localStorage === 'undefined') return
      const raw: Record<string, unknown> = {}
      for (const [path, entry] of this.files) raw[path] = serializeEntry(entry.content)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(raw))
    } catch {
      // storage may be unavailable or full; the virtual FS still works in memory
    }
  }

  private loadFromStorage(): Map<string, Entry> | null {
    try {
      if (typeof localStorage === 'undefined') return null
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      const map = new Map<string, Entry>()
      for (const [path, value] of Object.entries(parsed)) {
        const content = deserializeEntry(value)
        map.set(path, { content, snapshot: this.makeSnapshot(content) })
      }
      return map.size ? map : null
    } catch {
      return null
    }
  }

  private key(path: string): string {
    return path.length > 1 ? path.replace(/[\\/]+$/, '') : path
  }

  private join(dir: string, name: string): string {
    return joinPath(dir, name)
  }

  async read(path: string, kind: ContentKind): Promise<ReadResult> {
    const entry = this.files.get(this.key(path))
    if (!entry) return { ok: false, reason: 'not-found', message: 'File not found' }
    if (entry.content.kind === kind) {
      return { ok: true, content: entry.content, snapshot: entry.snapshot }
    }
    if (kind === 'text' && entry.content.kind === 'bytes') {
      return { ok: true, content: { kind: 'text', text: new TextDecoder().decode(entry.content.bytes) }, snapshot: entry.snapshot }
    }
    const bytes = entry.content.kind === 'bytes' ? entry.content.bytes : new TextEncoder().encode(entry.content.text)
    return { ok: true, content: { kind: 'bytes', bytes }, snapshot: entry.snapshot }
  }

  async write(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult> {
    const key = this.key(path)
    const existing = this.files.get(key)
    if (expected) {
      if (!existing || existing.snapshot.size !== expected.size || existing.snapshot.hash !== expected.hash) {
        return { ok: false, reason: 'changed-on-disk', message: 'The file changed on disk' }
      }
    }
    const snapshot = this.makeSnapshot(content)
    this.files.set(key, { content, snapshot })
    this.persist()
    return { ok: true, snapshot }
  }

  async rename(from: string, to: string): Promise<WriteResult> {
    const a = this.key(from)
    const b = this.key(to)
    const existing = this.files.get(a)
    if (!existing) return { ok: false, reason: 'not-found', message: 'File not found' }
    if (this.files.has(b)) return { ok: false, reason: 'exists', message: 'A file with that name already exists' }
    this.files.delete(a)
    this.files.set(b, existing)
    this.persist()
    return { ok: true, snapshot: existing.snapshot }
  }

  async moveToTrash(path: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const key = this.key(path)
    if (!this.files.delete(key)) return { ok: false, message: 'File not found' }
    this.persist()
    return { ok: true }
  }

  async stat(path: string): Promise<StatResult> {
    const key = this.key(path)
    const entry = this.files.get(key)
    if (entry) return { exists: true, isDir: false, snapshot: entry.snapshot }
    const prefix = key.endsWith('/') ? key : `${key}/`
    for (const p of this.files.keys()) {
      if (p.startsWith(prefix)) return { exists: true, isDir: true }
    }
    return { exists: false }
  }

  async addWorkspace(root: string): Promise<{ ok: true; root: string }> {
    const r = this.key(root)
    this.roots.add(r)
    return { ok: true, root: r }
  }

  async listDrawings(root: string, relDir: string): Promise<TreeEntry[]> {
    const rootKey = this.key(root)
    const dir = relDir ? this.join(rootKey, relDir) : rootKey
    const prefix = dir.endsWith('/') ? dir : `${dir}/`
    const dirs = new Map<string, string>()
    const files: TreeEntry[] = []
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue
      const rest = path.slice(prefix.length)
      if (!rest) continue
      const slash = rest.indexOf('/')
      if (slash === -1) {
        const format = formatOfPath(path)
        if (format) files.push({ name: rest, path, kind: 'file', format })
      } else {
        const seg = rest.slice(0, slash)
        dirs.set(seg, `${dir.replace(/\/$/, '')}/${seg}`)
      }
    }
    const entries: TreeEntry[] = [
      ...[...dirs.entries()].map(([name, path]) => ({ name, path, kind: 'dir' as const, hasDrawings: true })),
      ...files
    ]
    entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.kind === 'dir' ? -1 : 1))
    return entries
  }

  async pickFolder(): Promise<string | null> {
    return DEMO_ROOT
  }

  async openFilesDialog(): Promise<string[]> {
    const candidates = [...this.files.keys()].filter((p) => p.startsWith(`${DEMO_ROOT}/`))
    if (candidates.length === 0) return []
    const pick = candidates[this.openDialogCursor % candidates.length]
    this.openDialogCursor += 1
    return [pick]
  }

  async saveAsDialog(request: SaveAsRequest): Promise<string | null> {
    const dir = request.defaultDir ?? DEMO_ROOT
    const name = request.suggestedName || 'Untitled.excalidraw'
    let candidate = this.join(dir, name)
    const dot = name.indexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ''
    for (let n = 2; this.files.has(candidate); n++) {
      candidate = this.join(dir, `${stem} (${n})${ext}`)
    }
    return candidate
  }

  async reveal(): Promise<void> {
    // nothing to reveal in the virtual file system
  }

  async openExternal(url: string): Promise<boolean> {
    if (!/^(https?|mailto):/i.test(url)) return false
    try {
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      // ignore popup failures
    }
    return true
  }

  async kvLoad<T>(name: StoreName): Promise<T | null> {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(`flowdraw:${name}`)
        return raw ? (JSON.parse(raw) as T) : null
      }
    } catch {
      // fall through to memory
    }
    return (this.kv.get(name) as T) ?? null
  }

  async kvSave(name: StoreName, value: unknown): Promise<void> {
    this.kv.set(name, value)
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(`flowdraw:${name}`, JSON.stringify(value))
    } catch {
      // ignore quota errors in the browser demo
    }
  }

  async initialPaths(): Promise<string[]> {
    return []
  }

  async closeWindow(): Promise<void> {
    for (const cb of this.closeListeners) cb()
  }

  onFsChanged(cb: (batch: FsChangeBatch) => void): Unsubscribe {
    this.fsListeners.add(cb)
    return () => this.fsListeners.delete(cb)
  }

  onOpenPaths(cb: (paths: string[]) => void): Unsubscribe {
    this.openPathsListeners.add(cb)
    return () => this.openPathsListeners.delete(cb)
  }

  onCloseRequested(cb: () => void): Unsubscribe {
    this.closeListeners.add(cb)
    return () => this.closeListeners.delete(cb)
  }

  // --- test / demo hooks -------------------------------------------------

  /** A write made by "another program": emits a watcher event for open documents. */
  externalWrite(path: string, content: FileContent): Snapshot {
    const key = this.key(path)
    const existed = this.files.has(key)
    const snapshot = this.makeSnapshot(content)
    this.files.set(key, { content, snapshot })
    this.persist()
    this.emit({ path: key, kind: existed ? 'modified' : 'created', snapshot })
    return snapshot
  }

  externalDelete(path: string): void {
    const key = this.key(path)
    if (this.files.delete(key)) {
      this.persist()
      this.emit({ path: key, kind: 'removed' })
    }
  }

  externalRename(from: string, to: string): void {
    const a = this.key(from)
    const b = this.key(to)
    const entry = this.files.get(a)
    if (!entry) return
    this.files.delete(a)
    this.files.set(b, entry)
    this.persist()
    this.emit({ path: a, kind: 'removed' })
    this.emit({ path: b, kind: 'created', snapshot: entry.snapshot })
  }

  private emit(event: FsEvent): void {
    let root: string | null = null
    for (const r of this.roots) {
      if (event.path === r || event.path.startsWith(`${r}/`)) {
        root = r
        break
      }
    }
    const batch: FsChangeBatch = { root, events: [event] }
    queueMicrotask(() => {
      for (const cb of this.fsListeners) cb(batch)
    })
  }

  /** Direct access for tests. */
  rawFiles(): Map<string, FileContent> {
    const out = new Map<string, FileContent>()
    for (const [p, e] of this.files) out.set(p, e.content)
    return out
  }
}

export function textOf(content: FileContent | undefined): string | null {
  if (!content) return null
  return content.kind === 'text' ? content.text : null
}

export { hashContent, baseName, dirName }
