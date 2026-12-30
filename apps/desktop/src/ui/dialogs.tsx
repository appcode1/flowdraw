import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { baseName, formatOfPath, type SceneFormat } from '@flowdraw/core'
import type { FlowdrawController } from '../app/controller'
import { useApp, type Dialog, type ExportOptions, type Prompt, type SettingsSection } from '../app/store'
import { APP_VERSION, NOTICES } from '../app/notices'
import { Icon, Modal } from './common'

// ------------------------------------------------------------------ prompts

function PromptDialog({ controller, prompt }: { controller: FlowdrawController; prompt: Prompt }) {
  const primaryRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    primaryRef.current?.focus()
  }, [prompt.id])
  const cancel = () => controller.resolvePrompt(prompt.kind === 'confirm' ? false : 'cancel')
  return (
    <div className="modal-backdrop prompt-backdrop" role="presentation">
      <div
        className="modal small"
        role="alertdialog"
        aria-modal="true"
        aria-label={prompt.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
      >
        <header className="modal-header">
          <h2>{prompt.title}</h2>
        </header>
        <div className="modal-body">
          <p className="prompt-message">{prompt.message}</p>
          <div className="dialog-actions">
            {prompt.kind === 'confirm' ? (
              <>
                <button className="btn" onClick={() => controller.resolvePrompt(false)}>
                  {prompt.cancelLabel}
                </button>
                <button ref={primaryRef} className={`btn ${prompt.danger ? 'danger' : 'primary'}`} onClick={() => controller.resolvePrompt(true)}>
                  {prompt.confirmLabel}
                </button>
              </>
            ) : (
              <>
                <button className="btn" onClick={() => controller.resolvePrompt('cancel')}>
                  Cancel
                </button>
                <button className="btn" onClick={() => controller.resolvePrompt('discard')}>
                  Don't Save
                </button>
                {prompt.offerSaveAll ? (
                  <button ref={primaryRef} className="btn primary" onClick={() => controller.resolvePrompt('saveAll')}>
                    Save All
                  </button>
                ) : (
                  <button ref={primaryRef} className="btn primary" onClick={() => controller.resolvePrompt('save')}>
                    Save
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ rename

const FORMAT_LABEL: Record<SceneFormat, string> = { json: 'Excalidraw drawing', markdown: 'Obsidian Excalidraw note', svg: 'Excalidraw SVG image', png: 'Excalidraw PNG image' }

function conversionNote(from: SceneFormat, to: SceneFormat): string | null {
  if (from === to) return null
  if (from === 'markdown') return 'Note-only data (frontmatter, links, Text Elements) will be dropped on the next save.'
  if (to === 'markdown') return 'Saves as a new Obsidian Excalidraw note with fresh frontmatter and a drawing block.'
  if (to === 'svg' || to === 'png') return from === 'svg' || from === 'png' ? 'The picture is redrawn in the new format, keeping the same look.' : 'The drawing becomes an image; its picture is drawn on the next save.'
  return 'The picture is dropped; the file becomes Excalidraw scene JSON.'
}

function RenameDialog({ controller, target, onClose }: { controller: FlowdrawController; target: { path: string; format: SceneFormat }; onClose: () => void }) {
  const original = baseName(target.path)
  const [value, setValue] = useState(original)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    const lower = el.value.toLowerCase()
    const suffix = lower.endsWith('.excalidraw.md')
      ? '.excalidraw.md'
      : lower.endsWith('.excalidraw.svg')
        ? '.excalidraw.svg'
        : lower.endsWith('.excalidraw.png')
          ? '.excalidraw.png'
          : lower.endsWith('.excalidraw.json')
            ? '.excalidraw.json'
            : lower.endsWith('.excalidraw')
              ? '.excalidraw'
              : ''
    el.setSelectionRange(0, Math.max(0, el.value.length - suffix.length))
  }, [])

  const trimmed = value.trim()
  const newFormat = formatOfPath(trimmed)
  const converting = newFormat !== null && newFormat !== target.format
  const note = newFormat ? conversionNote(target.format, newFormat) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const res = await controller.performRename(target, value)
    setBusy(false)
    if ('ok' in res && res.ok) {
      onClose()
    } else if ('error' in res) {
      setError(res.error as string)
    }
  }

  return (
    <Modal title="Rename" onClose={onClose} width={480}>
      <form onSubmit={submit}>
        <label className="field">
          <span>File name</span>
          <input
            ref={inputRef}
            className="text-input"
            value={value}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
          />
        </label>
        <p className="field-note">
          {FORMAT_LABEL[target.format]}
          {converting && newFormat ? (
            <>
              {' '}
              → <strong>{FORMAT_LABEL[newFormat]}</strong>
            </>
          ) : null}
        </p>
        {note && <p className="field-warning">{note}</p>}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || trimmed === original}>
            {busy ? 'Renaming…' : 'Rename'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ------------------------------------------------------------------ export

function ExportDialog({ controller, initial, onClose }: { controller: FlowdrawController; initial: ExportOptions; onClose: () => void }) {
  const [opts, setOpts] = useState<ExportOptions>({ ...initial })
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<ExportOptions>) => setOpts((o) => ({ ...o, ...patch }))
  const run = async () => {
    if (busy) return
    setBusy(true)
    const ok = await controller.exportImage(opts)
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Modal title="Export image" onClose={onClose} width={430}>
      <div className="form-grid">
        <span className="form-label">Format</span>
        <div className="segmented" role="radiogroup" aria-label="Format">
          {(['png', 'svg'] as const).map((f) => (
            <button key={f} role="radio" aria-checked={opts.format === f} className={opts.format === f ? 'on' : ''} onClick={() => set({ format: f })}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <span className="form-label">Scale</span>
        <div className="segmented" role="radiogroup" aria-label="Scale">
          {([1, 2, 3] as const).map((s) => (
            <button key={s} role="radio" aria-checked={opts.scale === s} className={opts.scale === s ? 'on' : ''} onClick={() => set({ scale: s })}>
              {s}×
            </button>
          ))}
        </div>
        <span className="form-label">Background</span>
        <label className="switch">
          <input type="checkbox" checked={opts.background} onChange={(e) => set({ background: e.target.checked })} />
          <span className="slider" />
          <span className="switch-text">{opts.background ? 'On' : 'Off'}</span>
        </label>
        <span className="form-label">Dark mode</span>
        <label className="switch">
          <input type="checkbox" checked={opts.dark} onChange={(e) => set({ dark: e.target.checked })} />
          <span className="slider" />
          <span className="switch-text">{opts.dark ? 'On' : 'Off'}</span>
        </label>
        <span className="form-label">Embed scene</span>
        <label className="switch">
          <input type="checkbox" checked={opts.embedScene} onChange={(e) => set({ embedScene: e.target.checked })} />
          <span className="slider" />
          <span className="switch-text">{opts.embedScene ? 'On' : 'Off'}</span>
        </label>
        <p className="form-help">Lets Excalidraw and flowdraw reopen the image with its drawing. Only affects exported copies, never the open document.</p>
      </div>
      <div className="dialog-actions">
        <button className="btn" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void run()} disabled={busy}>
          {busy ? 'Exporting…' : 'Export…'}
        </button>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ settings

const CANVAS_LANGUAGES: Array<[string, string]> = [
  ['en', 'English'],
  ['zh-CN', '简体中文'],
  ['zh-TW', '繁體中文'],
  ['ja', '日本語'],
  ['ko', '한국어'],
  ['es-ES', 'Español'],
  ['fr-FR', 'Français'],
  ['de-DE', 'Deutsch'],
  ['pt-BR', 'Português (Brasil)'],
  ['ru-RU', 'Русский'],
  ['it-IT', 'Italiano'],
  ['nl-NL', 'Nederlands'],
  ['pl-PL', 'Polski'],
  ['tr-TR', 'Türkçe'],
  ['uk-UA', 'Українська'],
  ['vi-VN', 'Tiếng Việt'],
  ['hi-IN', 'हिन्दी'],
  ['id-ID', 'Bahasa Indonesia'],
  ['cs-CZ', 'Čeština'],
  ['sv-SE', 'Svenska'],
  ['ar-SA', 'العربية']
]

function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="settings-row">
      <div>
        <div className="settings-label">{label}</div>
        {hint && <div className="settings-hint">{hint}</div>}
      </div>
      <div className="settings-control">{children}</div>
    </div>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="slider" />
    </label>
  )
}

const SECTIONS: Array<[SettingsSection, string]> = [
  ['general', 'General'],
  ['appearance', 'Appearance'],
  ['editor', 'Editor'],
  ['library', 'Library'],
  ['about', 'About']
]

function SettingsDialog({ controller, initialSection, onClose }: { controller: FlowdrawController; initialSection?: SettingsSection; onClose: () => void }) {
  const settings = useApp((s) => s.settings)
  const [section, setSection] = useState<SettingsSection>(initialSection ?? 'general')
  const set = (patch: Partial<typeof settings>) => void controller.updateSettings(patch)
  return (
    <Modal title="Settings" onClose={onClose} width={760} className="settings-modal">
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, label]) => (
            <button key={id} className={section === id ? 'on' : ''} onClick={() => setSection(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {section === 'general' && (
            <>
              <Row label="Auto-save" hint="Save the drawing automatically after you stop editing.">
                <Toggle checked={settings.autoSave} onChange={(v) => set({ autoSave: v })} label="Auto-save" />
              </Row>
              <Row label="Auto-save delay (ms)" hint="How long after your last change flowdraw saves (300–10000, default 1000).">
                <input
                  className="text-input narrow"
                  type="number"
                  min={300}
                  max={10000}
                  step={100}
                  disabled={!settings.autoSave}
                  value={settings.autoSaveDelayMs}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    if (Number.isFinite(n)) void controller.updateSettings({ autoSaveDelayMs: n })
                  }}
                />
              </Row>
              <Row label="Restore last session" hint="Reopen the folder and tabs from your last session on launch.">
                <Toggle checked={settings.restoreSession} onChange={(v) => set({ restoreSession: v })} label="Restore last session" />
              </Row>
              <Row label="App language" hint="The interface language of flowdraw's own menus and dialogs.">
                <select className="text-input" value={settings.appLanguage} onChange={(e) => set({ appLanguage: e.target.value as 'system' | 'en' })}>
                  <option value="system">System default</option>
                  <option value="en">English</option>
                </select>
              </Row>
            </>
          )}
          {section === 'appearance' && (
            <>
              <Row label="Theme" hint="Applies to the app and the drawing canvas. An image file's picture keeps its own dark mode (Picture in this file).">
                <div className="segmented" role="radiogroup" aria-label="Theme">
                  {(['system', 'light', 'dark'] as const).map((t) => (
                    <button key={t} role="radio" aria-checked={settings.theme === t} className={settings.theme === t ? 'on' : ''} onClick={() => controller.setTheme(t)}>
                      {t === 'system' ? 'System' : t === 'light' ? 'Light' : 'Dark'}
                    </button>
                  ))}
                </div>
              </Row>
            </>
          )}
          {section === 'editor' && (
            <>
              <Row label="Canvas language" hint="Language of Excalidraw's own menus and labels. System default follows the app / OS language.">
                <select className="text-input" value={settings.canvasLanguage} onChange={(e) => set({ canvasLanguage: e.target.value })}>
                  <option value="system">System default</option>
                  {CANVAS_LANGUAGES.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Default export" hint="Used as the starting values of the Export image dialog.">
                <div className="export-summary">
                  {settings.lastExport.format.toUpperCase()} · {settings.lastExport.scale}× · background {settings.lastExport.background ? 'on' : 'off'} · dark {settings.lastExport.dark ? 'on' : 'off'} · embed{' '}
                  {settings.lastExport.embedScene ? 'on' : 'off'}
                </div>
              </Row>
            </>
          )}
          {section === 'library' && (
            <>
              <Row label="Shape library" hint="Your Excalidraw shape library is stored in library.json in flowdraw's app-data folder and shared by every drawing.">
                <button
                  className="btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText('library.json (app data folder)').catch(() => {})
                    controller.toast('The library lives in flowdraw’s app-data folder (library.json).', 'info')
                  }}
                >
                  Where is it?
                </button>
              </Row>
              <Row label="Reset library" hint="Removes your saved library so Excalidraw's default items come back next time the canvas loads.">
                <button
                  className="btn danger-outline"
                  onClick={async () => {
                    const ok = await controller.confirm('Reset library?', 'Remove your saved shape library? Excalidraw’s defaults come back the next time a drawing opens.', 'Reset library', true)
                    if (!ok) return
                    await controller.host.kvSave('library', null)
                    controller.toast('Library reset', 'success')
                  }}
                >
                  Reset library…
                </button>
              </Row>
            </>
          )}
          {section === 'about' && (
            <div className="about-block">
              <div className="about-title">flowdraw {APP_VERSION}</div>
              <p>Excalidraw drawings in local files — a standalone desktop app for .excalidraw, Obsidian .excalidraw.md notes, and .excalidraw.svg / .excalidraw.png images that carry their drawing.</p>
              <p>Excalidraw © Excalidraw team, MIT. Behaviours ported from the Orca Excalidraw plugin (MIT). Not affiliated with Orca, Stably, Obsidian or Excalidraw.</p>
              <p>flowdraw stores nothing outside this computer. No accounts, no telemetry, no network requests.</p>
              <div className="dialog-actions left">
                <button className="btn" onClick={() => controller.openDialog({ type: 'licences' })}>
                  Open-source licences
                </button>
                <button className="btn" onClick={() => controller.openDialog({ type: 'shortcuts' })}>
                  Keyboard shortcuts
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="dialog-actions">
        <button className="btn primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------ info dialogs

const SHORTCUTS: Array<[string, string]> = [
  ['New Drawing', 'Ctrl+N'],
  ['Open File…', 'Ctrl+O'],
  ['Open Folder…', 'Ctrl+Shift+O'],
  ['Save', 'Ctrl+S'],
  ['Save As…', 'Ctrl+Shift+S'],
  ['Export Image…', 'Ctrl+Shift+E'],
  ['Close Tab', 'Ctrl+W'],
  ['Close Window', 'Ctrl+Shift+W'],
  ['Rename…', 'F2'],
  ['Command Palette…', 'Ctrl+K / Ctrl+Shift+P'],
  ['Go to File…', 'Ctrl+P'],
  ['Toggle Sidebar', 'Ctrl+B'],
  ['Settings…', 'Ctrl+,'],
  ['Next / Previous Tab', 'Ctrl+Tab / Ctrl+Shift+Tab (also Ctrl+PageDown / PageUp)'],
  ['Reopen Closed Tab', 'Ctrl+Shift+T'],
  ['Cycle light/dark canvas theme', 'Shift+Alt+D'],
  ['Canvas tools, undo/redo, zoom, pan', 'Excalidraw’s own shortcuts (press ? inside the canvas)']
]

function InfoModal({ title, onClose, children, width = 520 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  return (
    <Modal title={title} onClose={onClose} width={width}>
      {children}
    </Modal>
  )
}

export function Dialogs({ controller }: { controller: FlowdrawController }) {
  const dialog = useApp((s) => s.dialog)
  const prompt = useApp((s) => s.prompt)
  const lastExport = useApp((s) => s.settings.lastExport)
  const platform = controller.host.platform
  const close = () => controller.closeDialog()
  const renderDialog = (d: Dialog) => {
    switch (d.type) {
      case 'rename':
        return <RenameDialog key={`${d.target.path}`} controller={controller} target={d.target} onClose={close} />
      case 'export':
        return <ExportDialog controller={controller} initial={lastExport} onClose={close} />
      case 'settings':
        return <SettingsDialog controller={controller} initialSection={d.section} onClose={close} />
      case 'shortcuts':
        return (
          <InfoModal title="Keyboard shortcuts" onClose={close} width={640}>
            <p className="field-note">On macOS, Cmd is used where Ctrl is shown. Canvas shortcuts belong to Excalidraw.</p>
            <table className="shortcuts-table">
              <tbody>
                {SHORTCUTS.map(([label, keys]) => (
                  <tr key={label}>
                    <td>{label.replace(/Ctrl/g, platform === 'macos' ? '⌘' : 'Ctrl')}</td>
                    <td>
                      <kbd>{keys.replace(/Ctrl/g, platform === 'macos' ? '⌘' : 'Ctrl')}</kbd>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dialog-actions">
              <button className="btn primary" onClick={close}>
                Close
              </button>
            </div>
          </InfoModal>
        )
      case 'about':
        return (
          <InfoModal title="About flowdraw" onClose={close} width={480}>
            <div className="about-block">
              <div className="about-title">flowdraw {APP_VERSION}</div>
              <p>Excalidraw drawings in local files.</p>
              <p>Built with Tauri 2, React, and @excalidraw/excalidraw {`0.18.1`}. Excalidraw behaviours ported from the Orca Excalidraw plugin under the MIT licence.</p>
              <p>Not affiliated with Orca, Stably, Obsidian, or Excalidraw. Local files only: no account, no telemetry, no network requests.</p>
              <div className="dialog-actions left">
                <button className="btn" onClick={() => controller.openDialog({ type: 'licences' })}>
                  Open-source licences
                </button>
                <button className="btn primary" onClick={close}>
                  Close
                </button>
              </div>
            </div>
          </InfoModal>
        )
      case 'licences':
        return (
          <InfoModal title="Open-source licences" onClose={close} width={640}>
            <pre className="licences">{NOTICES}</pre>
            <div className="dialog-actions">
              <button className="btn primary" onClick={close}>
                Close
              </button>
            </div>
          </InfoModal>
        )
      default:
        return null
    }
  }
  return (
    <>
      {dialog && renderDialog(dialog)}
      {prompt && <PromptDialog controller={controller} prompt={prompt} />}
    </>
  )
}

export { Icon }
