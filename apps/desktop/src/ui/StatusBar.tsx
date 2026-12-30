import { baseName, formatInfoOfPath, normalizePathKey } from '@flowdraw/core'
import type { FlowdrawController } from '../app/controller'
import { useApp, type TabInfo } from '../app/store'

function saveStatus(tab: TabInfo): { text: string; cls: string } {
  if (tab.state === 'conflict') return { text: 'Conflict — choose a version', cls: 'warn' }
  if (tab.state === 'deleted') return { text: 'Deleted on disk', cls: 'warn' }
  if (tab.saving) return { text: 'Saving…', cls: 'muted' }
  if (tab.failure) return { text: `Save failed — ${tab.failure}`, cls: 'error' }
  if (tab.stale) return { text: 'Updating picture…', cls: 'muted' }
  if (tab.dirty) return { text: tab.path ? 'Unsaved changes' : 'Unsaved drawing', cls: 'muted' }
  return { text: 'Saved', cls: 'ok' }
}

export function StatusBar({ controller }: { controller: FlowdrawController }) {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const workspace = useApp((s) => s.workspace)
  const autoSave = useApp((s) => s.settings.autoSave)
  if (!tab) {
    return (
      <footer className="statusbar">
        <span className="status-left muted">flowdraw 1.0.0</span>
        <span className="status-right muted">{controller.host.kind === 'memory' ? 'Browser demo workspace' : 'Local files only'}</span>
      </footer>
    )
  }
  const info = formatInfoOfPath(tab.path ?? '')
  const status = saveStatus(tab)
  let location = 'Unsaved drawing'
  if (tab.path) {
    location = tab.path
    if (workspace) {
      const rootKey = normalizePathKey(workspace.root)
      const pathKey = normalizePathKey(tab.path)
      if (pathKey.startsWith(`${rootKey}/`)) location = tab.path.slice(workspace.root.replace(/[\\/]+$/, '').length).replace(/^[\\/]+/, '')
    }
  }
  return (
    <footer className="statusbar">
      <span className="status-left">
        <span className={`badge badge-${tab.format}`}>{info?.badge ?? 'JSON'}</span>
        <span className="status-path" title={tab.path ?? 'Unsaved drawing'}>
          {location || baseName(tab.path ?? '')}
        </span>
      </span>
      <span className="status-right">
        <button
          className={`status-save ${status.cls}`}
          onClick={() => void controller.saveActive()}
          title="Save (Ctrl+S)"
          aria-live="polite"
        >
          {status.text}
        </button>
        <span className="status-autosave muted" title="Auto-save saves 1 s after your last change">
          Auto-save: {autoSave ? 'On' : 'Off'}
        </span>
      </span>
    </footer>
  )
}

export function Toasts({ controller }: { controller: FlowdrawController }) {
  const toasts = useApp((s) => s.toasts)
  if (toasts.length === 0) return null
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-message">{toast.message}</span>
          {toast.actionLabel && toast.action && (
            <button
              className="toast-action"
              onClick={() => {
                const run = toast.action
                controller.dismissToast(toast.id)
                run?.()
              }}
            >
              {toast.actionLabel}
            </button>
          )}
          <button className="toast-close" aria-label="Dismiss notification" onClick={() => controller.dismissToast(toast.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
