import { lazy, Suspense } from 'react'
import type { FlowdrawController } from '../app/controller'
import { useApp, type TabInfo } from '../app/store'
import { StartScreen } from './StartScreen'

const ExcalidrawEditor = lazy(() => import('../editor/ExcalidrawEditor'))

function ConflictBanner({ controller, tab }: { controller: FlowdrawController; tab: TabInfo }) {
  return (
    <div className="banner warn" role="alert">
      <span className="banner-icon" aria-hidden="true">
        ⚠
      </span>
      <div className="banner-text">
        <strong>This file changed on disk in a way flowdraw can't merge.</strong> Your unsaved changes are still here.
      </div>
      <div className="banner-actions">
        <button className="btn primary small" onClick={() => void controller.resolveConflict(tab.id, 'keepMine')}>
          Keep my version
        </button>
        <button className="btn small" onClick={() => void controller.resolveConflict(tab.id, 'useDisk')}>
          Use disk version
        </button>
        <button className="btn small" onClick={() => void controller.resolveConflict(tab.id, 'saveCopy')}>
          Save mine as copy…
        </button>
      </div>
    </div>
  )
}

function DeletedBanner({ controller, tab }: { controller: FlowdrawController; tab: TabInfo }) {
  return (
    <div className="banner warn" role="alert">
      <span className="banner-icon" aria-hidden="true">
        ⊘
      </span>
      <div className="banner-text">
        <strong>“{tab.title}” was deleted or moved on disk.</strong> Saving will recreate it.
      </div>
      <div className="banner-actions">
        <button
          className="btn primary small"
          onClick={() => {
            void controller.getEntry(tab.id)?.session.save({ force: true })
          }}
        >
          Save to recreate
        </button>
        <button className="btn small" onClick={() => void controller.requestCloseTab(tab.id)}>
          Close tab
        </button>
      </div>
    </div>
  )
}

function ErrorPanel({ controller, tab }: { controller: FlowdrawController; tab: TabInfo }) {
  return (
    <div className="error-panel" role="alert">
      <div className="error-card">
        <div className="error-icon" aria-hidden="true">
          ⚠
        </div>
        <h2>Cannot display this file as an Excalidraw drawing</h2>
        <p className="error-message">{tab.error}</p>
        {tab.format === 'markdown' && (
          <p className="error-help">
            A note needs a <code>## Drawing</code> block with a <code>json</code> or <code>compressed-json</code> fenced block.
          </p>
        )}
        <div className="error-actions">
          <button className="btn primary" onClick={() => tab.path && void controller.host.reveal(tab.path)}>
            Reveal in folder
          </button>
          <button
            className="btn"
            onClick={() => {
              void controller.getEntry(tab.id)?.session.retry()
            }}
          >
            Try again
          </button>
          <button className="btn" onClick={() => void controller.requestCloseTab(tab.id)}>
            Close tab
          </button>
        </div>
      </div>
    </div>
  )
}

export function MainArea({ controller, theme }: { controller: FlowdrawController; theme: 'light' | 'dark' }) {
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const preference = useApp((s) => s.settings.theme)

  if (!tab) {
    return (
      <main className="main-area">
        <StartScreen controller={controller} />
      </main>
    )
  }
  if (tab.state === 'error') {
    return (
      <main className="main-area">
        <ErrorPanel controller={controller} tab={tab} />
      </main>
    )
  }
  return (
    <main className="main-area">
      {tab.state === 'conflict' && <ConflictBanner controller={controller} tab={tab} />}
      {tab.state === 'deleted' && <DeletedBanner controller={controller} tab={tab} />}
      <div className="canvas-wrap">
        <Suspense fallback={<div className="canvas-loading">Loading canvas…</div>}>
          <ExcalidrawEditor key={tab.id} controller={controller} tabId={tab.id} theme={theme} preference={preference} />
        </Suspense>
      </div>
    </main>
  )
}
