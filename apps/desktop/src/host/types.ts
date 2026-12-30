// The host boundary: everything flowdraw needs from the Rust/Tauri core (or from MemoryHost in the
// browser and tests). Mirrors the Orca plugin's `window.orca` surface, plus workspace operations.
import type { ContentKind, SceneFormat } from '@flowdraw/core'

export type Snapshot = { mtimeMs: number; size: number; hash: string }
export type FileContent = { kind: 'text'; text: string } | { kind: 'bytes'; bytes: Uint8Array }

export type ReadResult =
  | { ok: true; content: FileContent; snapshot: Snapshot }
  | { ok: false; reason: 'not-found' | 'permission-denied' | 'io'; message: string }

export type WriteFailureReason = 'changed-on-disk' | 'not-found' | 'permission-denied' | 'io' | 'exists'
export type WriteResult = { ok: true; snapshot: Snapshot } | { ok: false; reason: WriteFailureReason; message: string }

export type StatResult = { exists: boolean; isDir?: boolean; snapshot?: Snapshot }

export type TreeEntry = {
  name: string
  path: string
  kind: 'dir' | 'file'
  format?: SceneFormat
  hasDrawings?: boolean
}

export type FsEvent = {
  path: string
  kind: 'created' | 'modified' | 'removed'
  snapshot?: Snapshot
}

export type FsChangeBatch = { root: string | null; events: FsEvent[] }

export type SaveAsRequest = { suggestedName: string; defaultDir?: string }
export type StoreName = 'settings' | 'library' | 'recent-files' | 'session'
export type Unsubscribe = () => void

export interface HostBridge {
  readonly kind: 'tauri' | 'memory'
  readonly platform: 'windows' | 'macos' | 'linux' | 'web'
  readonly locale: string

  read(path: string, kind: ContentKind): Promise<ReadResult>
  write(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult>
  rename(from: string, to: string): Promise<WriteResult>
  moveToTrash(path: string): Promise<{ ok: true } | { ok: false; message: string }>
  stat(path: string): Promise<StatResult>

  /** Registers a workspace root for listing and watching. */
  addWorkspace(root: string): Promise<{ ok: true; root: string } | { ok: false; message: string }>
  listDrawings(root: string, relDir: string): Promise<TreeEntry[]>

  pickFolder(): Promise<string | null>
  openFilesDialog(): Promise<string[]>
  saveAsDialog(request: SaveAsRequest): Promise<string | null>

  reveal(path: string): Promise<void>
  openExternal(url: string): Promise<boolean>

  kvLoad<T>(name: StoreName): Promise<T | null>
  kvSave(name: StoreName, value: unknown): Promise<void>

  initialPaths(): Promise<string[]>
  closeWindow(): Promise<void>

  onFsChanged(cb: (batch: FsChangeBatch) => void): Unsubscribe
  onOpenPaths(cb: (paths: string[]) => void): Unsubscribe
  onCloseRequested(cb: () => void): Unsubscribe
}

/** Stable hash used for snapshots (the Rust side computes the same FNV-1a 64-bit value). */
export function fnv1a(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i])
    hash = (hash * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

export function encodeContent(content: FileContent): Uint8Array {
  return content.kind === 'text' ? new TextEncoder().encode(content.text) : content.bytes
}

export function hashContent(content: FileContent): string {
  return fnv1a(encodeContent(content))
}
