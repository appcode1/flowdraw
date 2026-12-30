import { useEffect, type ReactNode } from 'react'
import type { SceneFormat } from '@flowdraw/core'

export type MenuItem = { label: string; run: () => void; danger?: boolean; disabled?: boolean } | { separator: true }

export function FormatIcon({ format, size = 16 }: { format: SceneFormat | null | undefined; size?: number }) {
  const color = format === 'markdown' ? '#4c6ef5' : format === 'svg' ? '#0c8599' : format === 'png' ? '#e8590c' : '#6965db'
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="format-icon">
      <rect x="2" y="1.5" width="12" height="13" rx="2.5" fill="none" stroke={color} strokeWidth="1.5" />
      {format === 'markdown' ? (
        <path d="M4.5 10.5v-5l2 2.4 2-2.4v5M11 5.5v5m0 0-1.6-1.7M11 10.5l1.6-1.7" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      ) : format === 'png' ? (
        <>
          <circle cx="6" cy="6" r="1.2" fill={color} />
          <path d="M3.5 11.5 6.6 8.6l2 1.8 1.6-1.4 2.3 2.5" fill="none" stroke={color} strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : format === 'svg' ? (
        <path d="M5.5 6 3.5 8l2 2M10.5 6l2 2-2 2M8.8 5.2 7.2 10.8" fill="none" stroke={color} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M4.5 11.2 8 4.6l3.5 6.6z" fill="none" stroke={color} strokeWidth="1.3" strokeLinejoin="round" />
      )}
    </svg>
  )
}

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  switch (name) {
    case 'plus':
      return (
        <svg {...common}>
          <path d="M8 3v10M3 8h10" />
        </svg>
      )
    case 'folder':
      return (
        <svg {...common}>
          <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z" />
        </svg>
      )
    case 'chevron':
      return (
        <svg {...common}>
          <path d="M6 3.5 10.5 8 6 12.5" />
        </svg>
      )
    case 'close':
      return (
        <svg {...common}>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      )
    case 'menu':
      return (
        <svg {...common}>
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
      )
    case 'refresh':
      return (
        <svg {...common}>
          <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v2.8h-2.8" />
        </svg>
      )
    case 'search':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M10.3 10.3 13.5 13.5" />
        </svg>
      )
    case 'warning':
      return (
        <svg {...common}>
          <path d="M8 2.2 14.2 12.8H1.8z" />
          <path d="M8 6.2v3.3M8 11.3v.2" />
        </svg>
      )
    case 'trash':
      return (
        <svg {...common}>
          <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8h5.8l.6-8M6.8 7v3.2M9.2 7v3.2" />
        </svg>
      )
    case 'pencil':
      return (
        <svg {...common}>
          <path d="M3 13l.6-2.8L10.8 3 13 5.2l-7.2 7.2zM9.6 4.2l2.2 2.2" />
        </svg>
      )
    case 'sidebar':
      return (
        <svg {...common}>
          <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
          <path d="M6 2.5v11" />
        </svg>
      )
    case 'export':
      return (
        <svg {...common}>
          <path d="M8 10.5V2.8M5 5.6 8 2.6l3 3M3 10v2.5h10V10" />
        </svg>
      )
    default:
      return null
  }
}

export function Modal({ title, onClose, children, width = 460, className = '' }: { title: string; onClose: () => void; children: ReactNode; width?: number; className?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="presentation">
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        <header className="modal-header">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  useEffect(() => {
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const left = typeof window !== 'undefined' ? Math.min(x, window.innerWidth - 220) : x
  const top = typeof window !== 'undefined' ? Math.min(y, window.innerHeight - items.length * 30 - 16) : y
  return (
    <div className="context-menu" role="menu" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {items.map((item, index) =>
        'separator' in item ? (
          <div key={`sep-${index}`} className="context-sep" role="separator" />
        ) : (
          <button
            key={item.label}
            role="menuitem"
            className={`context-item${item.danger ? ' danger' : ''}`}
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.run()
            }}
          >
            {item.label}
          </button>
        )
      )}
    </div>
  )
}

export function fuzzyScore(query: string, text: string): number {
  if (!query) return 0
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  const direct = t.indexOf(q)
  if (direct !== -1) return direct === 0 ? 1000 - t.length : 500 - direct
  let score = 0
  let qi = 0
  let last = -1
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      score += last === i - 1 ? 8 : 3
      if (i === 0 || /[\s/._-]/.test(t[i - 1])) score += 6
      last = i
      qi++
    }
  }
  return qi === q.length ? score : -1
}

export function shortcutLabel(platform: string, key: string): string {
  return platform === 'macos' ? key.replace('Ctrl', '⌘').replace('Shift+', '⇧') : key
}
