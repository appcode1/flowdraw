import { useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { baseName, dirName, formatOfPath, joinPath, type SceneFormat } from '@flowdraw/core'
import type { TreeEntry } from '../host/types'
import type { FlowdrawController } from '../app/controller'
import { useApp } from '../app/store'
import { ContextMenu, FormatIcon, Icon, type MenuItem } from './common'

const relTime = (ts: number): string => {
  if (!ts) return ''
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

export function Sidebar({ controller }: { controller: FlowdrawController }) {
  const workspace = useApp((s) => s.workspace)
  const dirs = useApp((s) => s.dirs)
  const expanded = useApp((s) => s.expanded)
  const recent = useApp((s) => s.recent)
  const tabs = useApp((s) => s.tabs)
  const activeId = useApp((s) => s.activeId)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)

  const openByPath = useMemo(() => {
    const map = new Map<string, { dirty: boolean; active: boolean; conflict: boolean }>()
    for (const t of tabs) {
      if (t.path) map.set(t.path, { dirty: t.dirty, active: t.id === activeId, conflict: t.state === 'conflict' })
    }
    return map
  }, [tabs, activeId])

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = useApp.getState().settings.sidebarWidth
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(480, Math.max(180, Math.round(startWidth + ev.clientX - startX)))
      void controller.updateSettings({ sidebarWidth: next })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const openFileMenu = (entry: TreeEntry, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const items: MenuItem[] = [
      { label: 'Open', run: () => void controller.openPath(entry.path) },
      { separator: true },
      { label: 'Rename…', run: () => controller.openRename(entry.path) },
      { label: 'Move to Trash…', danger: true, run: () => void controller.deleteTarget(entry.path) },
      { separator: true },
      { label: 'Reveal in File Explorer / Finder', run: () => void controller.host.reveal(entry.path) },
      { label: 'Copy Path', run: () => void navigator.clipboard?.writeText(entry.path).catch(() => {}) },
      { label: 'Copy Relative Path', run: () => { const root = workspace?.root; if (root) void navigator.clipboard?.writeText(entry.path.slice(root.length).replace(/^[\\/]+/, '')).catch(() => {}) } }
    ]
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  const openDirMenu = (entry: TreeEntry, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'New Drawing Here', run: () => void controller.newDrawingInFolder(entry.path) },
        { separator: true },
        { label: 'Collapse All', run: () => useApp.setState({ expanded: { [workspace?.root ?? '']: true } }) },
        { label: 'Reveal in File Explorer / Finder', run: () => void controller.host.reveal(entry.path) },
        { label: 'Copy Path', run: () => void navigator.clipboard?.writeText(entry.path).catch(() => {}) }
      ]
    })
  }

  const renderDir = (dirPath: string, depth: number, level: number) => {
    const entries = dirs[dirPath] ?? []
    return entries.map((entry) => {
      if (entry.kind === 'dir') {
        const isOpen = expanded[entry.path] === true
        return (
          <div key={entry.path} role="none">
            <button
              role="treeitem"
              aria-expanded={isOpen}
              aria-level={level}
              className="tree-row dir"
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => void controller.toggleDir(entry)}
              onContextMenu={(e) => openDirMenu(entry, e)}
              title={entry.path}
            >
              <span className={`chevron${isOpen ? ' open' : ''}`}>
                <Icon name="chevron" size={12} />
              </span>
              <Icon name="folder" size={15} />
              <span className="tree-label">{entry.name}</span>
            </button>
            {isOpen && <div role="group">{renderDir(entry.path, depth + 1, level + 1)}</div>}
          </div>
        )
      }
      const open = openByPath.get(entry.path)
      return (
        <button
          key={entry.path}
          role="treeitem"
          aria-level={level}
          aria-selected={open?.active === true}
          className={`tree-row file${open?.active ? ' active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 + 12 }}
          onClick={() => void controller.openPath(entry.path)}
          onContextMenu={(e) => openFileMenu(entry, e)}
          title={entry.path}
        >
          <FormatIcon format={entry.format} size={15} />
          <span className="tree-label">{entry.name}</span>
          {open?.conflict ? <span className="marker warn" title="Conflict">⚠</span> : open?.dirty ? <span className="marker dot" title="Unsaved changes" /> : null}
        </button>
      )
    })
  }

  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="sidebar-section">
        <div className="section-head">
          <span className="section-title">WORKSPACE</span>
          {workspace && (
            <span className="section-actions">
              <button className="icon-btn" title="New drawing in folder" aria-label="New drawing in folder" onClick={() => void controller.newDrawingInFolder(workspace.root)}>
                <Icon name="plus" size={14} />
              </button>
              <button className="icon-btn" title="Refresh folder" aria-label="Refresh folder" onClick={() => void controller.refreshWorkspace()}>
                <Icon name="refresh" size={14} />
              </button>
              <button className="icon-btn" title="Close folder" aria-label="Close folder" onClick={() => controller.closeWorkspace()}>
                <Icon name="close" size={14} />
              </button>
            </span>
          )}
        </div>
        {!workspace ? (
          <div className="sidebar-empty">
            <p>Open a folder to browse its drawings.</p>
            <button className="btn" onClick={() => void controller.openFolderDialog()}>
              Open folder…
            </button>
          </div>
        ) : (
          <div role="tree" aria-label={`Drawings in ${workspace.name}`} className="tree">
            <div className="tree-root" title={workspace.root}>
              <Icon name="folder" size={14} /> {workspace.name}
            </div>
            {renderDir(workspace.root, 0, 1)}
            {(dirs[workspace.root] ?? []).length === 0 && <div className="sidebar-empty small">No drawings in this folder yet.</div>}
          </div>
        )}
      </div>

      <div className="sidebar-section recent-section">
        <div className="section-head">
          <span className="section-title">RECENT</span>
          {recent.length > 0 && (
            <button className="link-btn" onClick={() => controller.clearRecent()}>
              Clear
            </button>
          )}
        </div>
        {recent.length === 0 ? (
          <div className="sidebar-empty small">Drawings you open appear here.</div>
        ) : (
          <ul className="recent-list">
            {recent.map((item) => (
              <li key={item.path}>
                <button
                  className="recent-row"
                  title={item.path}
                  onClick={() => void controller.openRecent(item.path)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({
                      x: e.clientX,
                      y: e.clientY,
                      items: [
                        { label: 'Open', run: () => void controller.openRecent(item.path) },
                        { label: 'Remove from List', run: () => controller.removeRecent(item.path) },
                        { label: 'Reveal in File Explorer / Finder', run: () => void controller.host.reveal(item.path) },
                        { label: 'Copy Path', run: () => void navigator.clipboard?.writeText(item.path).catch(() => {}) }
                      ]
                    })
                  }}
                >
                  <FormatIcon format={item.format} size={15} />
                  <span className="recent-text">
                    <span className="recent-name">{item.name}</span>
                    <span className="recent-dir">
                      {dirName(item.path)} · {relTime(item.openedAt)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="sidebar-resizer" onPointerDown={startResize} role="separator" aria-orientation="vertical" aria-label="Resize sidebar" />
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </aside>
  )
}

export function formatHint(format: SceneFormat): string {
  return format === 'markdown' ? 'Obsidian note' : format === 'svg' ? 'SVG image' : format === 'png' ? 'PNG image' : 'Drawing'
}

export { baseName, formatOfPath, joinPath }
