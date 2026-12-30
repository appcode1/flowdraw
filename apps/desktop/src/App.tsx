import { useEffect, type CSSProperties } from 'react'
import { baseName, formatOfPath, joinPath } from '@flowdraw/core'
import type { FlowdrawController } from './app/controller'
import { useApp } from './app/store'
import { Sidebar } from './ui/Sidebar'
import { TabStrip } from './ui/TabStrip'
import { MainArea } from './ui/MainArea'
import { StatusBar, Toasts } from './ui/StatusBar'
import { CommandPalette } from './ui/CommandPalette'
import { Dialogs } from './ui/dialogs'

export function App({ controller }: { controller: FlowdrawController }) {
  const ready = useApp((s) => s.ready)
  const settings = useApp((s) => s.settings)
  const systemTheme = useApp((s) => s.systemTheme)
  const theme = settings.theme === 'system' ? systemTheme : settings.theme

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      controller.handleKeyDown(e)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [controller])

  // Browser-demo drag & drop: import dropped drawing files into the virtual workspace and open them.
  useEffect(() => {
    if (controller.host.kind !== 'memory') return
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
    }
    const onDrop = async (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.files?.length) return
      e.preventDefault()
      const host = controller.host as unknown as { write: any; stat: any }
      for (const file of Array.from(e.dataTransfer.files)) {
        const format = formatOfPath(file.name)
        if (!format) {
          controller.toast(`Not an Excalidraw file: ${file.name}`, 'error')
          continue
        }
        const target = joinPath('/Demo/Imported', file.name)
        const content =
          format === 'png'
            ? { kind: 'bytes' as const, bytes: new Uint8Array(await file.arrayBuffer()) }
            : { kind: 'text' as const, text: await file.text() }
        const res = await host.write(target, content, null)
        if (res.ok) await controller.openPath(target)
        else controller.toast(`Couldn't import ${baseName(file.name)}: ${res.message}`, 'error')
      }
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('drop', onDrop)
    }
  }, [controller])

  if (!ready) return <div className="boot">Starting flowdraw…</div>

  return (
    <div className={`app${settings.sidebarOpen ? '' : ' sidebar-collapsed'}`} style={{ '--sidebar-width': `${settings.sidebarWidth}px` } as CSSProperties}>
      {settings.sidebarOpen && <Sidebar controller={controller} />}
      <div className="main">
        <TabStrip controller={controller} />
        <MainArea controller={controller} theme={theme} />
        <StatusBar controller={controller} />
      </div>
      <Toasts controller={controller} />
      <CommandPalette controller={controller} />
      <Dialogs controller={controller} />
    </div>
  )
}
