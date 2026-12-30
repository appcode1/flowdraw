import { useRef, useState } from 'react'
import type { FlowdrawController } from '../app/controller'
import { useApp, type TabInfo } from '../app/store'
import { ContextMenu, FormatIcon, Icon, type MenuItem } from './common'

function tabMarker(tab: TabInfo): { symbol: string; title: string; cls: string } | null {
  if (tab.state === 'conflict') return { symbol: '⚠', title: 'Conflict — this file changed on disk', cls: 'warn' }
  if (tab.state === 'deleted') return { symbol: '⊘', title: 'Deleted on disk', cls: 'muted' }
  if (tab.stale) return { symbol: '◌', title: 'Updating picture…', cls: 'stale' }
  if (tab.dirty || tab.saving) return { symbol: '●', title: tab.saving ? 'Saving…' : 'Unsaved changes', cls: 'dirty' }
  return null
}

export function TabStrip({ controller }: { controller: FlowdrawController }) {
  const tabs = useApp((s) => s.tabs)
  const activeId = useApp((s) => s.activeId)
  const workspace = useApp((s) => s.workspace)
  const platform = controller.host.platform
  const stripRef = useRef<HTMLDivElement>(null)
  const appBtnRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)

  const openAppMenu = () => {
    const rect = appBtnRef.current?.getBoundingClientRect()
    const x = rect ? rect.left : 8
    const y = rect ? rect.bottom + 4 : 44
    const cmds = controller.commands()
    const find = (id: string) => cmds.find((c) => c.id === id)
    const item = (id: string, label?: string): MenuItem | null => {
      const c = find(id)
      if (!c) return null
      return { label: label ?? c.label, run: c.run, disabled: c.enabled === false }
    }
    const items = [
      item('file.new'),
      item('file.open'),
      item('file.openFolder'),
      { separator: true } as MenuItem,
      item('file.save'),
      item('file.saveAs'),
      item('file.exportImage'),
      { separator: true } as MenuItem,
      item('view.commandPalette'),
      item('view.settings'),
      item('help.shortcuts'),
      item('help.about'),
      { separator: true } as MenuItem,
      item('file.closeWindow')
    ].filter((x): x is MenuItem => x !== null)
    setMenu({ x, y, items })
  }

  const openTabMenu = (tab: TabInfo, e: React.MouseEvent) => {
    e.preventDefault()
    const all = useApp.getState().tabs
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'Close', run: () => void controller.requestCloseTab(tab.id) },
        { label: 'Close Others', run: () => void closeMany(controller, all.filter((t) => t.id !== tab.id).map((t) => t.id)) },
        { label: 'Close All', run: () => void closeMany(controller, all.map((t) => t.id)) },
        { label: 'Close Saved', run: () => void closeMany(controller, all.filter((t) => !t.dirty && t.state !== 'conflict' && t.state !== 'deleted').map((t) => t.id)) },
        { separator: true },
        { label: 'Rename…', disabled: !tab.path, run: () => tab.path && controller.openRename(tab.path) },
        { label: 'Copy Path', disabled: !tab.path, run: () => tab.path && void navigator.clipboard?.writeText(tab.path).catch(() => {}) },
        {
          label: 'Copy Relative Path',
          disabled: !tab.path || !workspace,
          run: () => {
            if (tab.path && workspace) void navigator.clipboard?.writeText(tab.path.slice(workspace.root.length).replace(/^[\\/]+/, '')).catch(() => {})
          }
        },
        { label: 'Reveal in File Explorer / Finder', disabled: !tab.path, run: () => tab.path && void controller.host.reveal(tab.path) }
      ]
    })
  }

  return (
    <div className="tabstrip" role="tablist" aria-label="Open drawings">
      {platform !== 'macos' && (
        <button ref={appBtnRef} className="app-btn" onClick={openAppMenu} aria-label="Application menu" title="Menu">
          <span className="app-mark">▣</span>
          <span className="app-name">flow.</span>
        </button>
      )}
      <div
        className="tabs"
        ref={stripRef}
        onWheel={(e) => {
          if (stripRef.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) stripRef.current.scrollLeft += e.deltaY
        }}
      >
        {tabs.map((tab) => {
          const marker = tabMarker(tab)
          const active = tab.id === activeId
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className={`tab${active ? ' active' : ''}`}
              title={tab.path ?? 'Not saved yet'}
              onClick={() => controller.activate(tab.id)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  void controller.requestCloseTab(tab.id)
                }
              }}
              onContextMenu={(e) => openTabMenu(tab, e)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') controller.activate(tab.id)
              }}
            >
              <FormatIcon format={tab.format} size={15} />
              <span className="tab-title">{tab.title}</span>
              {marker && (
                <span className={`tab-marker ${marker.cls}`} title={marker.title} aria-label={marker.title}>
                  {marker.symbol}
                </span>
              )}
              <button
                className="tab-close"
                aria-label={`Close ${tab.title}`}
                title="Close tab"
                onClick={(e) => {
                  e.stopPropagation()
                  void controller.requestCloseTab(tab.id)
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          )
        })}
        <button className="new-tab-btn" aria-label="New drawing" title="New drawing (Ctrl+N)" onClick={() => controller.newDrawing()}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

async function closeMany(controller: FlowdrawController, ids: string[]): Promise<void> {
  for (const id of ids) {
    await controller.requestCloseTab(id)
  }
}
