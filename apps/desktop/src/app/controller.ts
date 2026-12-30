// The application controller: owns sessions, the workspace, persistence, prompts and commands.
// React components read the zustand store and call methods here.
import {
  DEFAULT_LOOK,
  baseName,
  contentKindOf,
  decodeImageScene,
  decodeScene,
  dirName,
  drawingJson,
  drawingStem,
  formatInfoOfPath,
  formatOfPath,
  isLook,
  isSceneError,
  joinPath,
  newDrawingScene,
  normalizePathKey,
  pathsEqual,
  pickExcalidrawLanguage,
  pickSavedAppState,
  untitledName,
  type DecodedScene,
  type FileContent,
  type Look,
  type Scene,
  type SceneFormat,
  type SceneFormat as Fmt,
  type ThemePreference
} from '@flowdraw/core'
import { useApp, DEFAULT_SETTINGS, type Dialog, type ExportOptions, type Prompt, type RecentEntry, type Settings, type TabInfo, type Toast } from './store'
import type { FsChangeBatch, HostBridge, ReadResult, Snapshot, TreeEntry, WriteResult } from '../host/types'
import { DocSession, type DocUiState, type ToastKind } from '../doc/session'
import { PictureSync } from '../doc/picture-sync'
import { drawPicture, lookOf, rememberLook, setRememberedLook } from '../doc/picture-render'
import { serializeScene } from '../doc/serialize'
import { convertScene } from '../doc/convert'
import { renderExport } from '../doc/exporter'

export type PromptResult = boolean | 'save' | 'discard' | 'cancel' | 'saveAll'
export type RenameResult = { ok: true; noop?: boolean } | { ok: false; error: string } | { cancelled: true }

export interface CommandDef {
  id: string
  label: string
  shortcut?: string
  run: () => void
  enabled?: boolean
}

interface SessionEntry {
  id: string
  session: DocSession
  picture: PictureSync
  untitledTitle?: string
  outsideChain: Promise<void>
}

const RECENT_LIMIT = 20
const CLOSED_LIMIT = 20

export function suffixForFormat(format: SceneFormat): string {
  return format === 'markdown' ? '.excalidraw.md' : format === 'svg' ? '.excalidraw.svg' : format === 'png' ? '.excalidraw.png' : '.excalidraw'
}

function normalizeSettings(raw: any): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS }
  if (raw && typeof raw === 'object') {
    if (raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system') s.theme = raw.theme
    if (raw.appLanguage === 'en' || raw.appLanguage === 'system') s.appLanguage = raw.appLanguage
    if (typeof raw.canvasLanguage === 'string') s.canvasLanguage = raw.canvasLanguage
    if (typeof raw.autoSave === 'boolean') s.autoSave = raw.autoSave
    if (typeof raw.autoSaveDelayMs === 'number' && Number.isFinite(raw.autoSaveDelayMs)) s.autoSaveDelayMs = Math.min(10000, Math.max(300, Math.round(raw.autoSaveDelayMs)))
    if (typeof raw.restoreSession === 'boolean') s.restoreSession = raw.restoreSession
    if (typeof raw.sidebarOpen === 'boolean') s.sidebarOpen = raw.sidebarOpen
    if (typeof raw.sidebarWidth === 'number' && Number.isFinite(raw.sidebarWidth)) s.sidebarWidth = Math.min(480, Math.max(180, Math.round(raw.sidebarWidth)))
    if (raw.lastExport && typeof raw.lastExport === 'object') {
      const e = raw.lastExport
      s.lastExport = {
        format: e.format === 'svg' ? 'svg' : 'png',
        scale: e.scale === 1 || e.scale === 2 || e.scale === 3 ? e.scale : 2,
        background: typeof e.background === 'boolean' ? e.background : true,
        dark: typeof e.dark === 'boolean' ? e.dark : false,
        embedScene: typeof e.embedScene === 'boolean' ? e.embedScene : true
      }
    }
    if (isLook(raw.lastLook)) s.lastLook = { ...raw.lastLook }
  }
  return s
}

function normalizeRecent(raw: any): RecentEntry[] {
  if (!raw || !Array.isArray(raw.items)) return []
  return raw.items
    .filter((i: any) => i && typeof i.path === 'string' && formatOfPath(i.path))
    .slice(0, RECENT_LIMIT)
    .map((i: any) => ({ path: i.path, name: baseName(i.path), format: formatOfPath(i.path) as SceneFormat, openedAt: typeof i.openedAt === 'number' ? i.openedAt : 0 }))
}

export class FlowdrawController {
  readonly host: HostBridge
  private readonly sessions = new Map<string, SessionEntry>()
  private activeId: string | null = null
  private settings: Settings = { ...DEFAULT_SETTINGS }
  private recent: RecentEntry[] = []
  private workspaceRoot: string | null = null
  private lastDir: string | undefined
  private tabCounter = 0
  private toastCounter = 0
  private promptCounter = 0
  private readonly promptResolvers = new Map<number, (value: any) => void>()
  private closedStack: string[] = []
  private sessionTimer: ReturnType<typeof setTimeout> | null = null
  private quitting = false
  private mediaQuery: MediaQueryList | null = null
  private unsubscribers: Array<() => void> = []
  private initialized = false

  readonly libraryAdapter = {
    load: async () => {
      try {
        const data = await this.host.kvLoad<any>('library')
        return Array.isArray(data?.libraryItems) ? data : null
      } catch (error) {
        console.error('The saved library is unreadable', error)
        return null
      }
    },
    save: async (data: unknown) => {
      try {
        await this.host.kvSave('library', data)
      } catch (error) {
        throw new Error(`The library could not be kept: ${(error as Error).message ?? error}`)
      }
      return data
    }
  }

  constructor(host: HostBridge) {
    this.host = host
  }

  // ================================================================ lifecycle

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    const [rawSettings, rawRecent, rawSession, initialPaths] = await Promise.all([
      this.host.kvLoad<any>('settings').catch(() => null),
      this.host.kvLoad<any>('recent-files').catch(() => null),
      this.host.kvLoad<any>('session').catch(() => null),
      this.host.initialPaths().catch(() => [])
    ])
    this.settings = normalizeSettings(rawSettings)
    setRememberedLook(this.settings.lastLook)
    this.recent = normalizeRecent(rawRecent)
    this.unsubscribers.push(this.host.onFsChanged((batch) => this.onFsChanged(batch)))
    this.unsubscribers.push(this.host.onOpenPaths((paths) => void this.openPaths(paths)))
    this.unsubscribers.push(this.host.onCloseRequested(() => void this.handleCloseRequest()))

    // Theme: follow the OS when the preference is 'system'.
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
      const onChange = () => {
        this.applyTheme()
      }
      this.mediaQuery.addEventListener?.('change', onChange)
      this.unsubscribers.push(() => this.mediaQuery?.removeEventListener?.('change', onChange))
    }
    useApp.setState({
      ready: true,
      settings: this.settings,
      recent: this.recent,
      workspace: null,
      dirs: {},
      expanded: {},
      tabs: [],
      activeId: null,
      hostKind: this.host.kind
    })
    this.applyTheme()

    if (this.settings.restoreSession && rawSession && Array.isArray(rawSession.tabs)) {
      if (typeof rawSession.workspaceRoot === 'string' && rawSession.workspaceRoot) {
        await this.openWorkspace(rawSession.workspaceRoot, { silent: true })
      }
      const paths = rawSession.tabs.filter((p: unknown) => typeof p === 'string')
      let activeId: string | null = null
      for (let i = 0; i < paths.length; i++) {
        const id = await this.openPath(paths[i], { activate: false, recent: false, silent: true })
        if (id && i === rawSession.activeIndex) activeId = id
      }
      if (activeId) this.activate(activeId)
      else if (useApp.getState().tabs.length > 0) this.activate(useApp.getState().tabs[0].id)
    }
    if (initialPaths.length > 0) await this.openPaths(initialPaths)
  }

  dispose(): void {
    for (const off of this.unsubscribers) off()
    this.unsubscribers = []
    for (const entry of this.sessions.values()) entry.session.dispose()
    this.sessions.clear()
  }

  // ================================================================ theme

  private readSystemTheme(): 'light' | 'dark' {
    try {
      return this.mediaQuery?.matches ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  }

  applyTheme(): void {
    const system = this.readSystemTheme()
    const theme = this.settings.theme === 'system' ? system : this.settings.theme
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme
      document.documentElement.classList.toggle('dark', theme === 'dark')
    }
    useApp.setState({ systemTheme: system })
  }

  /** Effective theme for the canvas ('light' | 'dark'). */
  canvasTheme(): 'light' | 'dark' {
    const st = useApp.getState()
    return st.settings.theme === 'system' ? st.systemTheme : st.settings.theme
  }

  // ================================================================ settings

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    const next = normalizeSettings({ ...this.settings, ...patch })
    if (patch.lastExport) next.lastExport = { ...this.settings.lastExport, ...patch.lastExport } as ExportOptions
    this.settings = next
    setRememberedLook(next.lastLook)
    useApp.setState({ settings: next })
    this.applyTheme()
    try {
      await this.host.kvSave('settings', next)
    } catch (error) {
      this.toast(`Couldn't save settings: ${(error as Error).message}`, 'error')
    }
    // Auto-save toggled on (or its delay changed) while documents are dirty: arm timers now.
    if (next.autoSave && (patch.autoSave !== undefined || patch.autoSaveDelayMs !== undefined)) {
      for (const entry of this.sessions.values()) entry.session.rearmAutoSave()
    }
  }

  setTheme(theme: ThemePreference): void {
    void this.updateSettings({ theme })
  }

  // ================================================================ toasts & dialogs

  toast(message: string, kind: ToastKind = 'info', action?: { label: string; run: () => void }): void {
    const id = ++this.toastCounter
    const t: Toast = { id, kind, message, actionLabel: action?.label, action: action?.run }
    useApp.setState((st) => ({ toasts: [...st.toasts, t].slice(-3) }))
    const ttl = kind === 'error' ? 8000 : 5000
    setTimeout(() => this.dismissToast(id), ttl)
  }

  dismissToast(id: number): void {
    useApp.setState((st) => ({ toasts: st.toasts.filter((t) => t.id !== id) }))
  }

  openDialog(dialog: Dialog): void {
    useApp.setState({ dialog, palette: null })
  }

  closeDialog(): void {
    useApp.setState({ dialog: null })
  }

  setPalette(palette: { mode: 'commands' | 'files'; query: string } | null): void {
    useApp.setState({ palette })
  }

  confirm(title: string, message: string, confirmLabel = 'OK', danger = false): Promise<boolean> {
    return this.ask<boolean>({
      kind: 'confirm',
      title,
      message,
      confirmLabel,
      cancelLabel: 'Cancel',
      danger
    })
  }

  promptSaveChanges(names: string[], offerSaveAll: boolean): Promise<'save' | 'discard' | 'cancel' | 'saveAll'> {
    return this.ask<'save' | 'discard' | 'cancel' | 'saveAll'>({
      kind: 'saveChanges',
      title: names.length > 1 ? 'Save changes before closing?' : 'Save changes before closing?',
      message:
        names.length > 1
          ? `${names.length} drawings have unsaved changes: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`
          : `Save changes to “${names[0]}” before closing?`,
      names,
      offerSaveAll
    })
  }

  private ask<T>(
    prompt:
      | Omit<Extract<Prompt, { kind: 'confirm' }>, 'id'>
      | Omit<Extract<Prompt, { kind: 'saveChanges' }>, 'id'>
  ): Promise<T> {
    return new Promise<T>((resolve) => {
      const id = ++this.promptCounter
      this.promptResolvers.set(id, resolve)
      useApp.setState({ prompt: { ...prompt, id } as Prompt, palette: null })
    })
  }

  resolvePrompt(value: PromptResult): void {
    const prompt = useApp.getState().prompt
    if (!prompt) return
    const resolve = this.promptResolvers.get(prompt.id)
    this.promptResolvers.delete(prompt.id)
    useApp.setState({ prompt: null })
    resolve?.(value)
  }

  // ================================================================ tabs & sessions

  private nextTabId(): string {
    return `tab-${++this.tabCounter}`
  }

  getEntry(id: string): SessionEntry | undefined {
    return this.sessions.get(id)
  }

  /** Id of the active tab (used by tests/e2e). */
  active(): string | null {
    return this.activeId
  }

  private tabInfoFor(entry: SessionEntry): TabInfo {
    const s = entry.session
    if (s.path && entry.untitledTitle) entry.untitledTitle = undefined
    return {
      id: entry.id,
      path: s.path,
      title: s.path ? baseName(s.path) : entry.untitledTitle ?? 'Untitled',
      format: s.format,
      dirty: s.dirty,
      state: s.state,
      error: s.error,
      stale: s.value.stale === true && (s.format === 'svg' || s.format === 'png'),
      look: s.value.look ?? null,
      saving: s.saving,
      failure: s.failure
    }
  }

  tabTitle(id: string): string {
    const entry = this.sessions.get(id)
    return entry ? this.tabInfoFor(entry).title : ''
  }

  private syncTab(id: string): void {
    const entry = this.sessions.get(id)
    if (!entry) return
    const info = this.tabInfoFor(entry)
    useApp.setState((st) => {
      const index = st.tabs.findIndex((t) => t.id === id)
      if (index === -1) return {}
      const tabs = st.tabs.slice()
      tabs[index] = info
      return { tabs }
    })
  }

  private createSession(options: {
    id: string
    path: string | null
    format: SceneFormat
    initial: DecodedScene
    initialContent: FileContent | null
    snapshot: Snapshot | null
  }): SessionEntry {
    const session = new DocSession({
      id: options.id,
      path: options.path,
      format: options.format,
      initial: options.initial,
      initialContent: options.initialContent,
      snapshot: options.snapshot,
      host: this.host,
      serialize: serializeScene,
      getAutoSave: () => ({ enabled: this.settings.autoSave, delayMs: this.settings.autoSaveDelayMs }),
      toast: (message, kind) => this.toast(message, kind ?? 'info'),
      onUpdate: () => this.syncTab(options.id)
    })
    const picture = new PictureSync({
      render: drawPicture,
      onError: (error) => this.toast(`Couldn't update the picture in this file: ${error.message}`, 'error')
    })
    session.picture = picture
    const entry: SessionEntry = { id: options.id, session, picture, outsideChain: Promise.resolve() }
    this.sessions.set(options.id, entry)
    picture.attach(session)
    return entry
  }

  private pushTab(id: string): void {
    const entry = this.sessions.get(id)
    if (!entry) return
    const info = this.tabInfoFor(entry)
    useApp.setState((st) => ({ tabs: [...st.tabs, info] }))
  }

  private findSessionByPath(path: string): SessionEntry | undefined {
    for (const entry of this.sessions.values()) {
      if (entry.session.path && pathsEqual(entry.session.path, path)) return entry
    }
    return undefined
  }

  activate(id: string): void {
    if (!this.sessions.has(id)) return
    this.activeId = id
    useApp.setState({ activeId: id, dialog: null, palette: null })
  }

  nextTab(delta: number): void {
    const { tabs, activeId } = useApp.getState()
    if (tabs.length < 2) return
    const index = tabs.findIndex((t) => t.id === activeId)
    const next = tabs[(index + delta + tabs.length) % tabs.length]
    if (next) this.activate(next.id)
  }

  newDrawing(): string {
    const id = this.nextTabId()
    const used = new Set([...this.sessions.values()].filter((e) => e.session.path === null).map((e) => e.untitledTitle ?? 'Untitled'))
    let title = 'Untitled'
    for (let n = 2; used.has(title); n++) title = `Untitled ${n}`
    const entry = this.createSession({ id, path: null, format: 'json', initial: newDrawingScene(), initialContent: null, snapshot: null })
    entry.untitledTitle = title
    this.pushTab(id)
    this.activate(id)
    return id
  }

  async newDrawingInFolder(dirPath: string): Promise<void> {
    const root = this.workspaceRoot
    try {
      const rel = root ? this.relativeTo(root, dirPath) : null
      const entries = root && rel !== null ? await this.host.listDrawings(root, rel) : []
      const names = entries.filter((e) => e.kind === 'file').map((e) => e.name)
      const name = untitledName(names, 'Untitled', '.excalidraw')
      const target = joinPath(dirPath, name)
      const res = await this.host.write(target, { kind: 'text', text: drawingJson() }, null)
      if (!res.ok) {
        this.toast(`Couldn't create the drawing: ${res.message}`, 'error')
        return
      }
      await this.refreshWorkspace()
      await this.openPath(target)
    } catch (error) {
      this.toast(`Couldn't create the drawing: ${(error as Error).message}`, 'error')
    }
  }

  async openPath(path: string, opts: { activate?: boolean; recent?: boolean; silent?: boolean } = {}): Promise<string | null> {
    const existing = this.findSessionByPath(path)
    if (existing) {
      if (opts.activate !== false) this.activate(existing.id)
      return existing.id
    }
    const info = formatInfoOfPath(path)
    if (!info) {
      if (!opts.silent) this.toast(`Not an Excalidraw file: ${baseName(path)}`, 'error')
      return null
    }
    let read: ReadResult
    try {
      read = await this.host.read(path, info.kind)
    } catch (error) {
      read = { ok: false, reason: 'io', message: (error as Error).message }
    }
    if (!read.ok) {
      if (!opts.silent) this.toast(`Couldn't open ${baseName(path)}: ${read.message}`, 'error')
      return null
    }
    let decoded: DecodedScene
    if (info.format === 'svg' || info.format === 'png') {
      decoded = decodeImageScene(read.content)
    } else {
      const text = read.content.kind === 'text' ? read.content.text : new TextDecoder().decode(read.content.bytes)
      decoded = decodeScene(text, { markdown: info.format === 'markdown' })
    }
    const id = this.nextTabId()
    this.createSession({ id, path, format: info.format, initial: decoded, initialContent: read.content, snapshot: read.snapshot })
    this.pushTab(id)
    if (opts.activate !== false || this.activeId === null) this.activate(id)
    if (opts.recent !== false) this.pushRecent(path)
    this.scheduleSessionSave()
    return id
  }

  async openFileDialog(): Promise<void> {
    const paths = await this.host.openFilesDialog()
    await this.openPaths(paths)
  }

  async openPaths(paths: string[]): Promise<void> {
    for (const path of paths) {
      if (!path) continue
      const st = await this.host.stat(path)
      if (st.exists && st.isDir) {
        await this.openWorkspace(path)
      } else {
        await this.openPath(path)
      }
    }
  }

  async requestCloseTab(id: string): Promise<void> {
    const entry = this.sessions.get(id)
    if (!entry) return
    const s = entry.session
    await s.commitNow()
    if (s.dirty || s.state === 'conflict') {
      const choice = await this.promptSaveChanges([this.tabInfoFor(entry).title], false)
      if (choice === 'cancel') return
      if (choice === 'save' || choice === 'saveAll') {
        const ok = await this.saveEntry(entry)
        if (!ok) return
      }
    }
    this.disposeTab(id)
  }

  private disposeTab(id: string): void {
    const entry = this.sessions.get(id)
    if (!entry) return
    const path = entry.session.path
    const { tabs, activeId } = useApp.getState()
    const index = tabs.findIndex((t) => t.id === id)
    this.sessions.delete(id)
    entry.session.dispose()
    if (path) {
      this.closedStack.push(path)
      if (this.closedStack.length > CLOSED_LIMIT) this.closedStack.shift()
    }
    const remaining = tabs.filter((t) => t.id !== id)
    let nextActive = activeId
    if (activeId === id) {
      const neighbor = remaining[Math.min(index, remaining.length - 1)]
      nextActive = neighbor ? neighbor.id : null
    }
    this.activeId = nextActive
    useApp.setState({ tabs: remaining, activeId: nextActive })
    this.scheduleSessionSave()
  }

  async reopenClosedTab(): Promise<void> {
    while (this.closedStack.length > 0) {
      const path = this.closedStack.pop() as string
      const st = await this.host.stat(path)
      if (st.exists && !st.isDir) {
        await this.openPath(path)
        return
      }
    }
  }

  // ================================================================ saving

  async saveEntry(entry: SessionEntry): Promise<boolean> {
    const s = entry.session
    if (s.path === null) return this.saveAsEntry(entry)
    const ok = await s.save()
    this.syncTab(entry.id)
    if (ok && s.path) this.pushRecent(s.path)
    return ok
  }

  async saveAsEntry(entry: SessionEntry): Promise<boolean> {
    const s = entry.session
    const stem = s.path ? drawingStem(s.path) : entry.untitledTitle ?? 'Untitled'
    const suggested = s.path ? baseName(s.path) : `${stem}.excalidraw`
    const defaultDir = s.path ? dirName(s.path) : this.lastDir
    const target = await this.host.saveAsDialog({ suggestedName: suggested, defaultDir })
    if (!target) return false
    return this.saveEntryAs(entry, target)
  }

  async saveEntryAs(entry: SessionEntry, target: string): Promise<boolean> {
    const s = entry.session
    const targetFormat = formatOfPath(target)
    if (!targetFormat) {
      this.toast('Unsupported file type. Use .excalidraw, .excalidraw.md, .excalidraw.svg or .excalidraw.png.', 'error')
      return false
    }
    if (s.path && pathsEqual(s.path, target)) return this.saveEntry(entry)
    if (targetFormat !== s.format && s.format === 'markdown') {
      const ok = await this.confirm(
        'Convert Obsidian note?',
        `Saving ${baseName(s.path ?? 'this note')} as ${baseName(target)} keeps the drawing but drops the note's frontmatter, links and Text Elements.`,
        'Convert'
      )
      if (!ok) return false
    }
    if (targetFormat !== s.format && targetFormat === 'markdown') {
      const ok = await this.confirm('Save as Obsidian note?', `${baseName(target)} will be saved as a new Obsidian Excalidraw note with fresh frontmatter and drawing block.`, 'Save as note')
      if (!ok) return false
    }
    const ok = await s.saveAsTo(target, (scene, from, to) => this.prepareConvert(scene, from, to))
    this.syncTab(entry.id)
    if (ok) {
      this.lastDir = dirName(target)
      this.pushRecent(target)
      this.scheduleSessionSave()
      await this.refreshWorkspace()
    }
    return ok
  }

  private async prepareConvert(scene: Scene, from: SceneFormat, to: SceneFormat): Promise<Scene> {
    let look: Look | undefined
    if ((to === 'svg' || to === 'png') && (from === 'svg' || from === 'png')) {
      look = isLook(scene.look) ? scene.look : await lookOf(scene)
    }
    return convertScene(scene, from, to, look)
  }

  async saveActive(): Promise<void> {
    const entry = this.activeId ? this.sessions.get(this.activeId) : undefined
    if (entry) await this.saveEntry(entry)
  }

  async saveActiveAs(): Promise<void> {
    const entry = this.activeId ? this.sessions.get(this.activeId) : undefined
    if (entry) await this.saveAsEntry(entry)
  }

  async revertActive(): Promise<void> {
    const entry = this.activeId ? this.sessions.get(this.activeId) : undefined
    if (!entry) return
    const s = entry.session
    if (!s.path) return
    const ok = await this.confirm('Revert file from disk?', `Discard unsaved changes in “${baseName(s.path)}” and load the file from disk?`, 'Revert', true)
    if (!ok) return
    await s.revertFromDisk()
    this.syncTab(entry.id)
  }

  // ================================================================ rename / delete

  openRename(path: string): void {
    const format = formatOfPath(path)
    if (!format) return
    this.openDialog({ type: 'rename', target: { path, format } })
  }

  async performRename(target: { path: string; format: SceneFormat }, newName: string): Promise<RenameResult> {
    const trimmed = newName.trim()
    if (!trimmed) return { ok: false, error: 'Enter a file name.' }
    if (/[<>:"/\\|?*\u0000-\u001f]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
      return { ok: false, error: 'A file name cannot contain \\ / : * ? " < > |' }
    }
    const newFormat = formatOfPath(trimmed)
    if (!newFormat) {
      return { ok: false, error: 'Use a supported extension: .excalidraw, .excalidraw.md, .excalidraw.svg or .excalidraw.png' }
    }
    const oldPath = target.path
    const oldFormat = formatOfPath(oldPath) as SceneFormat
    const newPath = joinPath(dirName(oldPath), trimmed)
    if (pathsEqual(newPath, oldPath)) return { ok: true, noop: true }
    if ((await this.host.stat(newPath)).exists) return { ok: false, error: `A file named “${trimmed}” already exists.` }
    const entry = this.findSessionByPath(oldPath)
    if (!entry) {
      const res = await this.host.rename(oldPath, newPath)
      if (!res.ok) return { ok: false, error: res.message }
      this.replaceRecentPath(oldPath, newPath)
      await this.refreshWorkspace()
      this.scheduleSessionSave()
      return { ok: true }
    }
    const s = entry.session
    if (oldFormat === newFormat) {
      const res = await this.host.rename(oldPath, newPath)
      if (!res.ok) return { ok: false, error: res.message }
      s.adoptMovedPath(newPath, res.snapshot)
      this.syncTab(entry.id)
      this.replaceRecentPath(oldPath, newPath)
      await this.refreshWorkspace()
      this.scheduleSessionSave()
      return { ok: true }
    }
    if (oldFormat === 'markdown') {
      const ok = await this.confirm(
        'Convert Obsidian note?',
        `Renaming to “${trimmed}” keeps the drawing but drops the note's frontmatter, links and Text Elements on the next save.`,
        'Convert'
      )
      if (!ok) return { cancelled: true }
    }
    if (newFormat === 'markdown') {
      const ok = await this.confirm('Convert to Obsidian note?', `“${trimmed}” will be saved as an Obsidian Excalidraw note with fresh frontmatter and a drawing block.`, 'Convert')
      if (!ok) return { cancelled: true }
    }
    await s.commitNow()
    const look =
      (oldFormat === 'svg' || oldFormat === 'png') && (newFormat === 'svg' || newFormat === 'png')
        ? isLook(s.value.look)
          ? s.value.look
          : await lookOf(s.value)
        : undefined
    const converted = convertScene(s.value, oldFormat, newFormat, look)
    const res = await this.host.rename(oldPath, newPath)
    if (!res.ok) return { ok: false, error: res.message }
    s.adoptConverted(newPath, converted, res.snapshot)
    this.syncTab(entry.id)
    this.replaceRecentPath(oldPath, newPath)
    this.pushRecent(newPath)
    await this.refreshWorkspace()
    this.scheduleSessionSave()
    return { ok: true }
  }

  async deleteTarget(path: string): Promise<void> {
    const name = baseName(path)
    const ok = await this.confirm('Move to Trash?', `Move “${name}” to the Trash?`, 'Move to Trash', true)
    if (!ok) return
    const res = await this.host.moveToTrash(path)
    if (!res.ok) {
      this.toast(`Couldn't move ${name} to the Trash: ${res.message}`, 'error')
      return
    }
    this.removeRecent(path)
    await this.refreshWorkspace()
    const entry = this.findSessionByPath(path)
    if (entry) await entry.session.handleOutsideChange()
  }

  // ================================================================ conflicts & picture options

  async resolveConflict(tabId: string, action: 'keepMine' | 'useDisk' | 'saveCopy'): Promise<void> {
    const entry = this.sessions.get(tabId)
    if (!entry) return
    if (action === 'saveCopy') {
      await this.saveConflictCopy(entry)
      return
    }
    await entry.session.resolveConflict(action)
    this.syncTab(tabId)
  }

  private async saveConflictCopy(entry: SessionEntry): Promise<void> {
    const s = entry.session
    if (!s.path) return
    const named = `${drawingStem(s.path)} (my copy)${suffixForFormat(s.format)}`
    const target = await this.host.saveAsDialog({ suggestedName: named, defaultDir: dirName(s.path) })
    if (!target) return
    const ok = await s.saveAsTo(target, (scene, from, to) => this.prepareConvert(scene, from, to))
    this.syncTab(entry.id)
    if (ok) {
      this.pushRecent(target)
      this.scheduleSessionSave()
      this.toast(`Saved copy as ${baseName(target)}`, 'success')
    }
  }

  async pictureLook(tabId: string): Promise<Look | null> {
    const entry = this.sessions.get(tabId)
    if (!entry) return null
    const s = entry.session
    if (s.format !== 'svg' && s.format !== 'png') return null
    return isLook(s.value.look) ? s.value.look : await lookOf(s.value)
  }

  /** "Picture in this file": change how this image document's picture is drawn. */
  async setPictureLook(tabId: string, patch: Partial<Look>): Promise<void> {
    const entry = this.sessions.get(tabId)
    if (!entry) return
    const s = entry.session
    if (s.isReadOnly() || (s.format !== 'svg' && s.format !== 'png')) return
    const current = isLook(s.value.look) ? s.value.look : await lookOf(s.value)
    const next: Look = { ...current, ...patch }
    rememberLook(next)
    void this.updateSettings({ lastLook: next })
    s.change({ ...s.value, look: next, stale: true })
    entry.picture.schedule()
  }

  async pictureDark(tabId: string): Promise<boolean> {
    return false
  }

  // ================================================================ export

  async exportImage(opts: ExportOptions): Promise<boolean> {
    const entry = this.activeId ? this.sessions.get(this.activeId) : undefined
    if (!entry) return false
    const s = entry.session
    await s.commitNow()
    void this.updateSettings({ lastExport: opts })
    try {
      const blob = await renderExport(s.value, opts)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const suggested = `${s.path ? drawingStem(s.path) : entry.untitledTitle ?? 'Untitled'}.${opts.format}`
      const target = await this.host.saveAsDialog({ suggestedName: suggested, defaultDir: s.path ? dirName(s.path) : this.lastDir })
      if (!target) return false
      const res = await this.host.write(target, { kind: 'bytes', bytes }, null)
      if (!res.ok) {
        this.toast(`Export failed: ${res.message}`, 'error')
        return false
      }
      this.toast(`Exported ${baseName(target)}`, 'success')
      return true
    } catch (error) {
      this.toast(`Export failed: ${(error as Error).message}`, 'error')
      return false
    }
  }

  // ================================================================ workspace

  async openFolderDialog(): Promise<void> {
    const folder = await this.host.pickFolder()
    if (folder) await this.openWorkspace(folder)
  }

  async openWorkspace(root: string, opts: { silent?: boolean } = {}): Promise<void> {
    const res = await this.host.addWorkspace(root)
    if (!res.ok) {
      if (!opts.silent) this.toast(`Couldn't open folder: ${res.message}`, 'error')
      return
    }
    this.workspaceRoot = res.root
    useApp.setState({ workspace: { root: res.root, name: baseName(res.root) || res.root }, dirs: {}, expanded: { [res.root]: true } })
    if (!this.settings.sidebarOpen) void this.updateSettings({ sidebarOpen: true })
    await this.refreshDirByPath(res.root)
    this.scheduleSessionSave()
  }

  closeWorkspace(): void {
    this.workspaceRoot = null
    useApp.setState({ workspace: null, dirs: {}, expanded: {} })
    this.scheduleSessionSave()
  }

  private relativeTo(root: string, path: string): string | null {
    if (pathsEqual(root, path)) return ''
    const r = root.replace(/[\\/]+$/, '')
    const key = normalizePathKey(path)
    const rootKey = normalizePathKey(r)
    if (!key.startsWith(`${rootKey}/`)) return null
    return path.replace(/\\/g, '/').slice(r.replace(/\\/g, '/').length + 1)
  }

  private isInsideWorkspace(path: string): boolean {
    const root = this.workspaceRoot
    if (!root) return false
    const rel = this.relativeTo(root, path)
    return rel !== null && rel !== ''
  }

  private async refreshDirByPath(dirPath: string): Promise<void> {
    const root = this.workspaceRoot
    if (!root) return
    const rel = this.relativeTo(root, dirPath)
    if (rel === null) return
    try {
      const entries = await this.host.listDrawings(root, rel)
      useApp.setState((st) => ({ dirs: { ...st.dirs, [dirPath]: entries } }))
    } catch (error) {
      console.error('Could not list drawings', error)
    }
  }

  /** Re-lists the root and every directory currently held in the cache. */
  async refreshWorkspace(): Promise<void> {
    const root = this.workspaceRoot
    if (!root) return
    const loaded = Object.keys(useApp.getState().dirs).filter((p) => p === root || this.isInsideWorkspace(p))
    const dirs = [...new Set([root, ...loaded])]
    for (const dir of dirs) await this.refreshDirByPath(dir)
    useApp.setState((st) => {
      const expanded: Record<string, boolean> = {}
      for (const [key, value] of Object.entries(st.expanded)) {
        if (key === root || dirs.includes(key)) expanded[key] = value
      }
      return { expanded }
    })
  }

  async toggleDir(entry: TreeEntry): Promise<void> {
    const isOpen = useApp.getState().expanded[entry.path] === true
    useApp.setState((st) => ({ expanded: { ...st.expanded, [entry.path]: !isOpen } }))
    if (!isOpen) await this.refreshDirByPath(entry.path)
  }

  // ================================================================ recents

  private saveRecent(): void {
    void this.host.kvSave('recent-files', { version: 1, items: this.recent }).catch(() => {})
  }

  pushRecent(path: string): void {
    const format = formatOfPath(path)
    if (!format) return
    const entry: RecentEntry = { path, name: baseName(path), format, openedAt: Date.now() }
    this.recent = [entry, ...this.recent.filter((r) => !pathsEqual(r.path, path))].slice(0, RECENT_LIMIT)
    useApp.setState({ recent: this.recent })
    this.saveRecent()
  }

  private replaceRecentPath(oldPath: string, newPath: string): void {
    const format = formatOfPath(newPath)
    let changed = false
    this.recent = this.recent.map((r) => {
      if (!pathsEqual(r.path, oldPath)) return r
      changed = true
      return { ...r, path: newPath, name: baseName(newPath), format: format ?? r.format }
    })
    if (changed) {
      useApp.setState({ recent: this.recent })
      this.saveRecent()
    }
  }

  removeRecent(path: string): void {
    this.recent = this.recent.filter((r) => !pathsEqual(r.path, path))
    useApp.setState({ recent: this.recent })
    this.saveRecent()
  }

  clearRecent(): void {
    this.recent = []
    useApp.setState({ recent: [] })
    this.saveRecent()
  }

  async openRecent(path: string): Promise<void> {
    const st = await this.host.stat(path)
    if (!st.exists || st.isDir) {
      this.removeRecent(path)
      this.toast('File no longer exists', 'info')
      return
    }
    await this.openPath(path)
  }

  // ================================================================ watcher events

  private onFsChanged(batch: FsChangeBatch): void {
    if (this.workspaceRoot) {
      const root = this.workspaceRoot
      const relevant = batch.events.some((e) => pathsEqual(root, e.path) || this.isInsideWorkspace(e.path))
      if (relevant) void this.refreshWorkspace()
    }
    for (const event of batch.events) {
      const entry = this.findSessionByPath(event.path)
      if (!entry) continue
      // Different docs are independent; events for the same doc run in order.
      entry.outsideChain = entry.outsideChain
        .then(() => entry.session.handleOutsideChange())
        .catch((error) => console.error('Outside change handling failed', error))
    }
  }

  // ================================================================ session persistence & closing

  private scheduleSessionSave(): void {
    if (this.sessionTimer !== null) clearTimeout(this.sessionTimer)
    this.sessionTimer = setTimeout(() => {
      this.sessionTimer = null
      void this.persistSessionNow()
    }, 500)
  }

  private async persistSessionNow(): Promise<void> {
    if (this.sessionTimer !== null) {
      clearTimeout(this.sessionTimer)
      this.sessionTimer = null
    }
    const { tabs, activeId } = useApp.getState()
    const paths: string[] = []
    let activeIndex = -1
    for (const tab of tabs) {
      if (!tab.path) continue
      if (tab.id === activeId) activeIndex = paths.length
      paths.push(tab.path)
    }
    try {
      await this.host.kvSave('session', { version: 1, workspaceRoot: this.workspaceRoot, tabs: paths, activeIndex })
    } catch {
      // session persistence is best-effort
    }
  }

  async handleCloseRequest(): Promise<void> {
    if (this.quitting) return
    this.quitting = true
    try {
      for (const entry of this.sessions.values()) await entry.session.commitNow()
      const dirty = [...this.sessions.values()].filter((e) => e.session.dirty || e.session.state === 'conflict')
      if (dirty.length > 0) {
        const choice = await this.promptSaveChanges(
          dirty.map((e) => this.tabInfoFor(e).title),
          dirty.length > 1
        )
        if (choice === 'cancel') return
        if (choice === 'save' || choice === 'saveAll') {
          for (const entry of dirty) {
            const ok = await this.saveEntry(entry)
            if (!ok) {
              this.toast('Close cancelled: a drawing could not be saved', 'error')
              return
            }
          }
        }
      }
      await this.persistSessionNow()
      await this.host.closeWindow()
    } finally {
      this.quitting = false
    }
  }

  toggleSidebar(): void {
    void this.updateSettings({ sidebarOpen: !this.settings.sidebarOpen })
  }

  // ================================================================ commands & shortcuts

  private modLabel(key: string): string {
    return this.host.platform === 'macos' ? `⌘${key}` : `Ctrl+${key}`
  }

  private modShiftLabel(key: string): string {
    return this.host.platform === 'macos' ? `⇧⌘${key}` : `Ctrl+Shift+${key}`
  }

  workspaceFiles(): Array<{ path: string; name: string; format: SceneFormat }> {
    const { dirs, workspace, expanded } = useApp.getState()
    if (!workspace) return []
    const out: Array<{ path: string; name: string; format: SceneFormat }> = []
    const seen = new Set<string>()
    const walk = (dir: string) => {
      for (const entry of dirs[dir] ?? []) {
        if (entry.kind === 'file' && entry.format) {
          if (!seen.has(entry.path)) {
            seen.add(entry.path)
            out.push({ path: entry.path, name: entry.name, format: entry.format })
          }
        } else if (entry.kind === 'dir' && expanded[entry.path] && dirs[entry.path]) {
          walk(entry.path)
        }
      }
    }
    walk(workspace.root)
    // Include known files from collapsed folders too, using the cached listings.
    for (const [dir, entries] of Object.entries(dirs)) {
      if (dir === workspace.root) continue
      for (const entry of entries) {
        if (entry.kind === 'file' && entry.format && !seen.has(entry.path)) {
          seen.add(entry.path)
          out.push({ path: entry.path, name: entry.name, format: entry.format })
        }
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
  }

  commands(): CommandDef[] {
    const st = useApp.getState()
    const active = st.tabs.find((t) => t.id === st.activeId) ?? null
    const hasWorkspace = st.workspace !== null
    const list: CommandDef[] = [
      { id: 'file.new', label: 'New Drawing', shortcut: this.modLabel('N'), run: () => void this.newDrawing() },
      { id: 'file.open', label: 'Open File…', shortcut: this.modLabel('O'), run: () => void this.openFileDialog() },
      { id: 'file.openFolder', label: 'Open Folder…', shortcut: this.modShiftLabel('O'), run: () => void this.openFolderDialog() },
      { id: 'file.save', label: 'Save', shortcut: this.modLabel('S'), run: () => void this.saveActive(), enabled: !!active },
      { id: 'file.saveAs', label: 'Save As…', shortcut: this.modShiftLabel('S'), run: () => void this.saveActiveAs(), enabled: !!active },
      { id: 'file.exportImage', label: 'Export Image…', shortcut: this.modShiftLabel('E'), run: () => this.openDialog({ type: 'export' }), enabled: !!active && active.state !== 'error' },
      { id: 'file.closeTab', label: 'Close Tab', shortcut: this.modLabel('W'), run: () => active && void this.requestCloseTab(active.id), enabled: !!active },
      { id: 'file.closeWindow', label: 'Close Window', shortcut: this.modShiftLabel('W'), run: () => void this.handleCloseRequest() },
      { id: 'file.revert', label: 'Revert File from Disk', run: () => void this.revertActive(), enabled: !!active && !!active.path },
      { id: 'file.rename', label: 'Rename…', shortcut: 'F2', run: () => active?.path && this.openRename(active.path), enabled: !!active?.path },
      { id: 'file.delete', label: 'Move to Trash…', run: () => active?.path && void this.deleteTarget(active.path), enabled: !!active?.path },
      { id: 'file.reveal', label: 'Reveal in File Explorer / Finder', run: () => active?.path && void this.host.reveal(active.path), enabled: !!active?.path },
      { id: 'file.copyPath', label: 'Copy Path', run: () => active?.path && void navigator.clipboard?.writeText(active.path).catch(() => {}), enabled: !!active?.path },
      { id: 'view.toggleSidebar', label: 'Toggle Sidebar', shortcut: this.modLabel('B'), run: () => this.toggleSidebar() },
      { id: 'view.commandPalette', label: 'Command Palette…', shortcut: this.modLabel('K'), run: () => this.setPalette({ mode: 'commands', query: '' }) },
      { id: 'view.quickOpen', label: 'Go to File…', shortcut: this.modLabel('P'), run: () => this.setPalette({ mode: 'files', query: '' }) },
      { id: 'view.settings', label: 'Settings…', shortcut: this.modLabel(','), run: () => this.openDialog({ type: 'settings' }) },
      { id: 'view.themeLight', label: 'Theme: Light', run: () => this.setTheme('light') },
      { id: 'view.themeDark', label: 'Theme: Dark', run: () => this.setTheme('dark') },
      { id: 'view.themeSystem', label: 'Theme: System', run: () => this.setTheme('system') },
      { id: 'tab.next', label: 'Next Tab', shortcut: this.modLabel('Tab'), run: () => this.nextTab(1), enabled: st.tabs.length > 1 },
      { id: 'tab.previous', label: 'Previous Tab', shortcut: this.modShiftLabel('Tab'), run: () => this.nextTab(-1), enabled: st.tabs.length > 1 },
      { id: 'tab.reopen', label: 'Reopen Closed Tab', shortcut: this.modShiftLabel('T'), run: () => void this.reopenClosedTab() },
      { id: 'workspace.newDrawing', label: 'New Drawing in Folder', run: () => hasWorkspace && void this.newDrawingInFolder(st.workspace!.root), enabled: hasWorkspace },
      { id: 'workspace.refresh', label: 'Refresh Folder', run: () => void this.refreshWorkspace(), enabled: hasWorkspace },
      { id: 'workspace.close', label: 'Close Folder', run: () => this.closeWorkspace(), enabled: hasWorkspace },
      { id: 'help.shortcuts', label: 'Keyboard Shortcuts', run: () => this.openDialog({ type: 'shortcuts' }) },
      { id: 'help.about', label: 'About flowdraw', run: () => this.openDialog({ type: 'about' }) }
    ]
    if (st.hostKind === 'memory') {
      list.push({
        id: 'demo.reset',
        label: 'Reset Demo Workspace',
        run: () => {
          const host = this.host as unknown as { resetDemo?: () => void }
          if (host.resetDemo) {
            host.resetDemo()
            window.location.reload()
          }
        }
      })
    }
    return list
  }

  runCommand(id: string): void {
    const cmd = this.commands().find((c) => c.id === id)
    if (cmd && cmd.enabled !== false) cmd.run()
  }

  /** Global keydown handler. Returns true when the event was handled. */
  handleKeyDown(e: KeyboardEvent): boolean {
    const st = useApp.getState()
    if (st.dialog || st.prompt) return false
    const target = e.target as HTMLElement | null
    const inField = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
    const mod = e.ctrlKey || e.metaKey
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
    const run = (fn: () => void) => {
      e.preventDefault()
      e.stopPropagation()
      fn()
      return true
    }
    if (st.palette) {
      // The palette input handles its own keys; Ctrl+K / Ctrl+P still toggle it closed.
      if (mod && (key === 'k' || key === 'p')) {
        return run(() => this.setPalette(null))
      }
      return false
    }
    if (key === 'F2' && !mod && !inField) {
      const active = st.tabs.find((t) => t.id === st.activeId)
      if (active?.path) return run(() => this.openRename(active.path as string))
      return false
    }
    if (!mod) return false
    if (key === 's') return run(() => void (e.shiftKey ? this.saveActiveAs() : this.saveActive()))
    if (key === 'n' && !e.shiftKey && !e.altKey) return run(() => void this.newDrawing())
    if (key === 'o') return run(() => void (e.shiftKey ? this.openFolderDialog() : this.openFileDialog()))
    if (key === 'e' && e.shiftKey) return run(() => this.openDialog({ type: 'export' }))
    if (key === 'w') return run(() => void (e.shiftKey ? this.handleCloseRequest() : st.activeId && this.requestCloseTab(st.activeId)))
    if (key === 'k' || (key === 'p' && e.shiftKey)) return run(() => this.setPalette({ mode: 'commands', query: '' }))
    if (key === 'p' && !e.shiftKey) return run(() => this.setPalette({ mode: 'files', query: '' }))
    if (key === 'b' && !e.shiftKey) return run(() => this.toggleSidebar())
    if (key === ',' && !e.shiftKey) return run(() => this.openDialog({ type: 'settings' }))
    if (key === 'Tab') return run(() => this.nextTab(e.shiftKey ? -1 : 1))
    if (key === 'PageDown') return run(() => this.nextTab(1))
    if (key === 'PageUp') return run(() => this.nextTab(-1))
    if (key === 't' && e.shiftKey) return run(() => void this.reopenClosedTab())
    return false
  }
}

/** Canvas language resolution (Excalidraw codes): explicit setting → app/OS languages → default. */
export function resolveCanvasLanguage(setting: string, appLocale: string | undefined, codes: readonly string[], defaultCode: string): string {
  if (setting && setting !== 'system') {
    return codes.includes(setting) ? setting : defaultCode
  }
  const tags = [appLocale, ...(typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [])]
  return pickExcalidrawLanguage(tags, codes, defaultCode)
}

export { pickSavedAppState, contentKindOf, isSceneError }
