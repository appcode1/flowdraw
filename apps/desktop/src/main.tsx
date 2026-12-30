// Globals must be set before any @excalidraw/excalidraw module evaluates (it is lazy-loaded by
// the editor component, so importing this first is enough).
import './editor/globals'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { createHost } from './host'
import { FlowdrawController } from './app/controller'

const host = createHost()
const controller = new FlowdrawController(host)
;(window as unknown as { __flowdraw?: FlowdrawController }).__flowdraw = controller

// Native OS drag & drop in the desktop shell: dropped files and folders open (or become the workspace).
if (host.kind === 'tauri') {
  void import('@tauri-apps/api/webview')
    .then(({ getCurrentWebview }) =>
      getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'drop') {
          const paths = (event.payload as { paths?: string[] }).paths ?? []
          if (paths.length > 0) void controller.openPaths(paths)
        }
      })
    )
    .catch(() => {})
}

createRoot(document.getElementById('root') as HTMLElement).render(<App controller={controller} />)
void controller.init()
