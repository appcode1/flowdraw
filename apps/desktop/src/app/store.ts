import { create } from 'zustand'
import { DEFAULT_LOOK, type Look, type SceneFormat, type ThemePreference } from '@flowdraw/core'
import type { TreeEntry } from '../host/types'
import type { DocUiState, ToastKind } from '../doc/session'

export interface ExportOptions {
  format: 'png' | 'svg'
  scale: 1 | 2 | 3
  background: boolean
  dark: boolean
  embedScene: boolean
}

export interface Settings {
  version: 1
  theme: ThemePreference
  appLanguage: 'system' | 'en'
  /** 'system' or an Excalidraw language code */
  canvasLanguage: string
  autoSave: boolean
  autoSaveDelayMs: number
  restoreSession: boolean
  sidebarOpen: boolean
  sidebarWidth: number
  lastExport: ExportOptions
  lastLook: Look
}

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  theme: 'system',
  appLanguage: 'system',
  canvasLanguage: 'system',
  autoSave: true,
  autoSaveDelayMs: 1000,
  restoreSession: true,
  sidebarOpen: true,
  sidebarWidth: 260,
  lastExport: { format: 'png', scale: 2, background: true, dark: false, embedScene: true },
  lastLook: { ...DEFAULT_LOOK }
}

export interface TabInfo {
  id: string
  path: string | null
  title: string
  format: SceneFormat
  dirty: boolean
  state: DocUiState
  error: string | null
  stale: boolean
  look: Look | null
  saving: boolean
  failure: string | null
}

export interface Toast {
  id: number
  kind: ToastKind
  message: string
  actionLabel?: string
  action?: () => void
}

export interface RecentEntry {
  path: string
  name: string
  format: SceneFormat
  openedAt: number
}

export type Prompt =
  | { id: number; kind: 'confirm'; title: string; message: string; confirmLabel: string; cancelLabel: string; danger: boolean }
  | { id: number; kind: 'saveChanges'; title: string; message: string; names: string[]; offerSaveAll: boolean }

export type RenameTarget = { path: string; format: SceneFormat }

export type Dialog =
  | { type: 'export' }
  | { type: 'settings'; section?: SettingsSection }
  | { type: 'shortcuts' }
  | { type: 'about' }
  | { type: 'rename'; target: RenameTarget }
  | { type: 'licences' }

export type SettingsSection = 'general' | 'appearance' | 'editor' | 'library' | 'about'

export interface PaletteState {
  mode: 'commands' | 'files'
  query: string
}

export interface AppState {
  ready: boolean
  settings: Settings
  systemTheme: 'light' | 'dark'
  workspace: { root: string; name: string } | null
  dirs: Record<string, TreeEntry[]>
  expanded: Record<string, boolean>
  tabs: TabInfo[]
  activeId: string | null
  recent: RecentEntry[]
  toasts: Toast[]
  dialog: Dialog | null
  prompt: Prompt | null
  palette: PaletteState | null
  /** bumped whenever the active tab's canvas should be remounted */
  hostKind: 'tauri' | 'memory'
}

export const useApp = create<AppState>(() => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  systemTheme: 'light',
  workspace: null,
  dirs: {},
  expanded: {},
  tabs: [],
  activeId: null,
  recent: [],
  toasts: [],
  dialog: null,
  prompt: null,
  palette: null,
  hostKind: 'memory'
}))

export function selectActiveTab(state: AppState): TabInfo | null {
  return state.tabs.find((t) => t.id === state.activeId) ?? null
}
