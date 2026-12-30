import { useEffect, useMemo, useRef, useState } from 'react'
import type { SceneFormat } from '@flowdraw/core'
import type { FlowdrawController } from '../app/controller'
import { useApp } from '../app/store'
import { FormatIcon, fuzzyScore } from './common'

interface Item {
  key: string
  group: 'Commands' | 'Files' | 'Recent'
  label: string
  hint?: string
  icon?: SceneFormat
  run: () => void
}

export function CommandPalette({ controller }: { controller: FlowdrawController }) {
  const palette = useApp((s) => s.palette)
  const activeId = useApp((s) => s.activeId)
  // Subscribe to the file tree and recents so results update when a folder finishes loading
  // while the palette is already open.
  const dirs = useApp((s) => s.dirs)
  const expanded = useApp((s) => s.expanded)
  const recent = useApp((s) => s.recent)
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const query = palette?.query ?? ''
  const mode = palette?.mode ?? 'commands'

  const items = useMemo<Item[]>(() => {
    if (!palette) return []
    const out: Item[] = []
    const files = controller.workspaceFiles()
    const matches = (text: string) => (query ? fuzzyScore(query, text) : 0)

    if (mode === 'commands') {
      const cmds = controller
        .commands()
        .filter((c) => c.enabled !== false)
        .map((c) => ({ c, score: matches(c.label) }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score)
      for (const { c } of cmds.slice(0, 40)) {
        out.push({ key: `cmd:${c.id}`, group: 'Commands', label: c.label, hint: c.shortcut, run: c.run })
      }
    }
    if (query || mode === 'files') {
      const fileHits = files
        .map((f) => ({ f, score: query ? Math.max(matches(f.name), matches(f.path) - 50) : 0 }))
        .filter((x) => x.score >= 0)
        .sort((a, b) => b.score - a.score)
      for (const { f } of fileHits.slice(0, 30)) {
        out.push({ key: `file:${f.path}`, group: 'Files', label: f.name, hint: f.path, icon: f.format, run: () => void controller.openPath(f.path) })
      }
      const recentHits = recent
        .map((r) => ({ r, score: query ? Math.max(matches(r.name), matches(r.path) - 50) : 0 }))
        .filter((x) => x.score >= 0)
      for (const { r } of recentHits.slice(0, 10)) {
        out.push({ key: `recent:${r.path}`, group: 'Recent', label: r.name, hint: r.path, icon: r.format, run: () => void controller.openRecent(r.path) })
      }
    } else if (!query) {
      for (const r of recent.slice(0, 8)) {
        out.push({ key: `recent:${r.path}`, group: 'Recent', label: r.name, hint: r.path, icon: r.format, run: () => void controller.openRecent(r.path) })
      }
    }
    return out
  }, [palette, query, mode, activeId, dirs, expanded, recent])

  useEffect(() => {
    setSelected(0)
  }, [query, mode, palette !== null])

  useEffect(() => {
    if (palette) {
      const id = requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
      return () => cancelAnimationFrame(id)
    }
    return undefined
  }, [palette !== null])

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)
    el?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  if (!palette) return null

  const close = () => controller.setPalette(null)
  const runItem = (item: Item | undefined) => {
    if (!item) return
    controller.setPalette(null)
    // Let the palette close before running so dialogs/inputs receive focus cleanly.
    setTimeout(() => item.run(), 0)
  }

  let lastGroup: string | null = null
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()} role="presentation">
      <div className="palette" role="dialog" aria-modal="true" aria-label={mode === 'files' ? 'Go to file' : 'Command palette'}>
        <input
          ref={inputRef}
          className="palette-input"
          autoFocus
          placeholder={mode === 'files' ? 'Search drawings by name…' : 'Type a command or file name…'}
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items[selected] ? `palette-item-${selected}` : undefined}
          onChange={(e) => controller.setPalette({ mode, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelected((i) => Math.min(items.length - 1, i + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelected((i) => Math.max(0, i - 1))
            } else if (e.key === 'Enter') {
              e.preventDefault()
              runItem(items[selected])
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              close()
            } else if (e.key === 'Tab') {
              e.preventDefault()
              setSelected((i) => (items.length ? (i + (e.shiftKey ? -1 : 1) + items.length) % items.length : 0))
            }
          }}
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {items.length === 0 && <div className="palette-empty">No matches</div>}
          {items.map((item, index) => {
            const header = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <div key={item.key}>
                {header && <div className="palette-group">{header}</div>}
                <div
                  id={`palette-item-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={index === selected}
                  className={`palette-item${index === selected ? ' selected' : ''}`}
                  onMouseEnter={() => setSelected(index)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runItem(item)}
                >
                  {item.icon ? <FormatIcon format={item.icon} size={15} /> : <span className="palette-cmd-icon">›</span>}
                  <span className="palette-label">{item.label}</span>
                  {item.hint && <span className="palette-hint">{item.hint}</span>}
                </div>
              </div>
            )
          })}
        </div>
        <div className="palette-footer">
          <span>↑↓ navigate</span>
          <span>↵ run</span>
          <span>esc close</span>
        </div>
      </div>
    </div>
  )
}
