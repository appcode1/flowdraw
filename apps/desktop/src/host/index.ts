import type { HostBridge } from './types'
import { MemoryHost } from './memory'
import { TauriHost } from './tauri'

export * from './types'

/** Tauri when running inside the desktop shell, MemoryHost in the browser build and tests. */
export function createHost(): HostBridge {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return new TauriHost()
  }
  return new MemoryHost()
}
