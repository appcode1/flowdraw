// HostBridge backed by the Rust/Tauri core (src-tauri). Every command is an app command; the
// capability file grants only plugins (dialog, opener, window-state).
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { ContentKind, SceneFormat } from '@flowdraw/core'
import type {
  FsChangeBatch,
  HostBridge,
  ReadResult,
  SaveAsRequest,
  Snapshot,
  StatResult,
  StoreName,
  TreeEntry,
  Unsubscribe,
  WriteResult,
  FileContent
} from './types'

type RawRead = { ok: true; content: { kind: 'text'; text: string } | { kind: 'bytes'; bytes: number[] }; snapshot: Snapshot } | { ok: false; reason: string; message: string }

function toWriteResult(raw: any): WriteResult {
  if (raw?.ok) return { ok: true, snapshot: raw.snapshot }
  return { ok: false, reason: raw?.reason ?? 'io', message: raw?.message ?? 'Unknown error' }
}

function subscribe<T>(event: string, cb: (payload: T) => void): Unsubscribe {
  let disposed = false
  let unlisten: (() => void) | null = null
  void listen<T>(event, (e) => cb(e.payload)).then((fn) => {
    if (disposed) fn()
    else unlisten = fn
  })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export class TauriHost implements HostBridge {
  readonly kind = 'tauri' as const
  readonly platform: 'windows' | 'macos' | 'linux'
  readonly locale: string

  constructor() {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
    this.platform = /Mac/i.test(ua) || /Macintosh/.test(ua) ? 'macos' : /Linux/i.test(ua) && !/Android/i.test(ua) && !/Windows/i.test(ua) ? 'linux' : 'windows'
    this.locale = (typeof navigator !== 'undefined' && navigator.language) || 'en-US'
  }

  async read(path: string, kind: ContentKind): Promise<ReadResult> {
    const raw = await invoke<RawRead>('fs_read', { path, kind })
    if (!raw.ok) return { ok: false, reason: raw.reason as any, message: raw.message }
    if (raw.content.kind === 'text') return { ok: true, content: { kind: 'text', text: raw.content.text }, snapshot: raw.snapshot }
    return { ok: true, content: { kind: 'bytes', bytes: Uint8Array.from(raw.content.bytes) }, snapshot: raw.snapshot }
  }

  async write(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult> {
    if (content.kind === 'text') {
      return toWriteResult(await invoke('fs_write_text', { path, text: content.text, expected }))
    }
    return toWriteResult(await invoke('fs_write_bytes', { path, bytes: Array.from(content.bytes), expected }))
  }

  async rename(from: string, to: string): Promise<WriteResult> {
    return toWriteResult(await invoke('fs_rename', { from, to }))
  }

  async moveToTrash(path: string): Promise<{ ok: true } | { ok: false; message: string }> {
    try {
      await invoke('fs_move_to_trash', { path })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: String(error) }
    }
  }

  async stat(path: string): Promise<StatResult> {
    return await invoke<StatResult>('fs_stat', { path })
  }

  async addWorkspace(root: string): Promise<{ ok: true; root: string } | { ok: false; message: string }> {
    try {
      const resolved = await invoke<string>('workspace_add', { root })
      return { ok: true, root: resolved }
    } catch (error) {
      return { ok: false, message: String(error) }
    }
  }

  async listDrawings(root: string, relDir: string): Promise<TreeEntry[]> {
    const entries = await invoke<Array<{ name: string; path: string; kind: 'dir' | 'file'; format?: SceneFormat; hasDrawings?: boolean }>>('workspace_list', { root, rel: relDir })
    return entries
  }

  async pickFolder(): Promise<string | null> {
    return await invoke<string | null>('dialog_pick_folder')
  }

  async openFilesDialog(): Promise<string[]> {
    return await invoke<string[]>('dialog_open_files')
  }

  async saveAsDialog(request: SaveAsRequest): Promise<string | null> {
    return await invoke<string | null>('dialog_save_as', { suggested: request.suggestedName, defaultDir: request.defaultDir ?? null })
  }

  async reveal(path: string): Promise<void> {
    await invoke('os_reveal', { path })
  }

  async openExternal(url: string): Promise<boolean> {
    try {
      return await invoke<boolean>('open_external', { url })
    } catch {
      return false
    }
  }

  async kvLoad<T>(name: StoreName): Promise<T | null> {
    const value = await invoke<T | null>('kv_load', { name })
    return value ?? null
  }

  async kvSave(name: StoreName, value: unknown): Promise<void> {
    await invoke('kv_save', { name, value })
  }

  async initialPaths(): Promise<string[]> {
    return await invoke<string[]>('app_initial_paths')
  }

  async closeWindow(): Promise<void> {
    await invoke('window_close_now')
  }

  onFsChanged(cb: (batch: FsChangeBatch) => void): Unsubscribe {
    return subscribe<FsChangeBatch>('fs://changed', cb)
  }

  onOpenPaths(cb: (paths: string[]) => void): Unsubscribe {
    return subscribe<{ paths: string[] }>('app://open-paths', (payload) => cb(payload.paths ?? []))
  }

  onCloseRequested(cb: () => void): Unsubscribe {
    return subscribe<unknown>('window://close-requested', () => cb())
  }
}
