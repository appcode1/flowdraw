import { dirName } from '@flowdraw/core'
import type { FlowdrawController } from '../app/controller'
import { useApp } from '../app/store'
import { FormatIcon } from './common'

export function StartScreen({ controller }: { controller: FlowdrawController }) {
  const recent = useApp((s) => s.recent)
  const workspace = useApp((s) => s.workspace)
  return (
    <div className="start-screen">
      <div className="start-card">
        <div className="start-logo" aria-hidden="true">
          <FormatIcon format="json" size={40} />
        </div>
        <h1>flowdraw</h1>
        <p className="tagline">Excalidraw drawings in local files</p>
        <div className="start-actions">
          <button className="btn primary" onClick={() => controller.newDrawing()}>
            New drawing
          </button>
          <button className="btn" onClick={() => void controller.openFileDialog()}>
            Open file…
          </button>
          <button className="btn" onClick={() => void controller.openFolderDialog()}>
            Open folder…
          </button>
        </div>
        {recent.length > 0 ? (
          <div className="start-recent">
            <div className="start-recent-title">Recent</div>
            <ul>
              {recent.slice(0, 8).map((item) => (
                <li key={item.path}>
                  <button className="start-recent-row" onClick={() => void controller.openRecent(item.path)} title={item.path}>
                    <FormatIcon format={item.format} size={16} />
                    <span className="recent-name">{item.name}</span>
                    <span className="recent-dir">{dirName(item.path)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="start-hint">
            Drawings are plain <code>.excalidraw</code>, <code>.excalidraw.md</code>, <code>.excalidraw.svg</code> and <code>.excalidraw.png</code> files. Open one, or start a new
            drawing.
          </p>
        )}
        {workspace && recent.length > 0 && <p className="start-hint">Or pick a drawing from {workspace.name} in the sidebar.</p>}
      </div>
    </div>
  )
}
