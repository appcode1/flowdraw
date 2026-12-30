// The Excalidraw 0.18.1 canvas inside a flowdraw tab. Ported from the Orca Excalidraw plugin's
// build/src/editor.jsx (MIT): session wiring, baseline logic, theme echo handling, main menu,
// welcome screen, language, links, library and "Picture in this file".
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  WelcomeScreen,
  defaultLang,
  getNonDeletedElements,
  hashElementsVersion,
  isElementLink,
  languages,
  restore,
  serializeAsJSON,
  useHandleLibrary
} from '@excalidraw/excalidraw'
// The imperative API type is not re-exported from the package root in 0.18; keep the surface loose.
type ExcalidrawImperativeAPI = any
import '@excalidraw/excalidraw/index.css'
import { SAVED_APP_STATE, editedScene, nextScale, pickSavedAppState, type Look, type Scene, type ThemePreference } from '@flowdraw/core'
import { resolveCanvasLanguage, type FlowdrawController } from '../app/controller'
import { useApp } from '../app/store'

const EXTERNAL_LINK = /^(https?|mailto):/i
const modKey = (platform: string, key: string) => (platform === 'macos' ? `⌘${key}` : `Ctrl+${key}`)

function sceneVersion(elements: readonly any[], appState: Record<string, any>, files: Record<string, unknown>): string {
  return [hashElementsVersion(elements), ...SAVED_APP_STATE.map((key) => appState[key]), Object.keys(files).length].join(':')
}

function restoreScene(scene: Scene) {
  return restore({ ...(scene as any), appState: pickSavedAppState(scene.appState) }, null, null, { repairBindings: true })
}

function useResolvedPictureLook(controller: FlowdrawController, tabId: string): Look | null {
  const [look, setLook] = useState<Look | null>(null)
  const tab = useApp((s) => s.tabs.find((t) => t.id === tabId))
  useEffect(() => {
    let alive = true
    void controller.pictureLook(tabId).then((next) => {
      if (alive) setLook(next)
    })
    return () => {
      alive = false
    }
  }, [controller, tabId, tab?.look, tab?.state, tab?.stale])
  return look
}

function PersistedLibrary({ controller, api }: { controller: FlowdrawController; api: ExcalidrawImperativeAPI | null }) {
  useHandleLibrary({ excalidrawAPI: api, adapter: controller.libraryAdapter as any })
  return null
}

function PictureOptions({ controller, tabId }: { controller: FlowdrawController; tabId: string }) {
  const look = useResolvedPictureLook(controller, tabId)
  const [optimistic, setOptimistic] = useState<Look | null>(null)
  if (!look) return null
  const shown: Look = optimistic ?? look
  const pick = (event: any, change: Partial<Look>) => {
    event?.preventDefault?.()
    setOptimistic({ ...shown, ...change })
    void controller.setPictureLook(tabId, change)
  }
  return (
    <MainMenu.Group title="Picture in this file">
      <MainMenu.Item onSelect={(event: any) => pick(event, { scale: nextScale(shown.scale) })} shortcut={`${shown.scale}×`}>
        Scale
      </MainMenu.Item>
      <MainMenu.Item onSelect={(event: any) => pick(event, { background: !shown.background })} shortcut={shown.background ? 'On' : 'Off'}>
        Background
      </MainMenu.Item>
      <MainMenu.Item onSelect={(event: any) => pick(event, { dark: !shown.dark })} shortcut={shown.dark ? 'On' : 'Off'}>
        Dark mode
      </MainMenu.Item>
    </MainMenu.Group>
  )
}

export interface ExcalidrawEditorProps {
  controller: FlowdrawController
  tabId: string
  theme: 'light' | 'dark'
  preference: ThemePreference
}

export default function ExcalidrawEditor({ controller, tabId, theme, preference }: ExcalidrawEditorProps) {
  const entry = controller.getEntry(tabId)!
  const doc = entry.session
  // Canvas language: explicit setting → app/OS locale → English (port of the plugin's pickLanguage).
  const [language] = useState(() => {
    const st = useApp.getState().settings
    const appLocale = st.appLanguage === 'en' ? 'en' : controller.host.locale
    return resolveCanvasLanguage(st.canvasLanguage, appLocale, languages.map((l) => l.code), defaultLang.code)
  })
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null)
  const [mountKey, setMountKey] = useState(0)
  const shown = useRef<string | undefined>(undefined)
  const reportedTheme = useRef(theme)
  const pictureAvailable = doc.format === 'svg' || doc.format === 'png'

  // Obsidian's 8-character element IDs (patched into Excalidraw) key off this attribute.
  useEffect(() => {
    if (doc.format === 'markdown') document.documentElement.dataset.document = 'markdown'
    else delete document.documentElement.dataset.document
    return () => {
      delete document.documentElement.dataset.document
    }
  }, [doc.format])

  // Outside replacements: merge into the live canvas (in place, history cleared, viewport untouched).
  useEffect(() => {
    const off = doc.onReplace(() => {
      const instance = apiRef.current
      shown.current = undefined
      if (!instance || doc.state === 'error') {
        setMountKey((k) => k + 1)
        return
      }
      const restored = restoreScene(doc.value)
      instance.addFiles(Object.values(restored.files) as any)
      instance.updateScene({
        elements: restored.elements as any,
        appState: pickSavedAppState(restored.appState) as any,
        captureUpdate: CaptureUpdateAction.NEVER
      })
      instance.history.clear()
    })
    return off
  }, [doc])

  const initialData = useMemo(() => {
    if (doc.state === 'error') return null
    const restored = restoreScene(doc.value)
    const kept = doc.view
    if (kept && Number.isFinite(kept.scrollX) && Number.isFinite(kept.scrollY) && Number.isFinite(kept.zoom) && kept.zoom > 0) {
      return { ...restored, appState: { ...restored.appState, scrollX: kept.scrollX, scrollY: kept.scrollY, zoom: { value: kept.zoom } } }
    }
    return { ...restored, scrollToContent: true }
  }, [mountKey])

  const onChange = (elements: readonly any[], appState: any, files: any) => {
    // Keep the canvas view for this tab; it never reaches the file.
    const view = { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value }
    const prev = doc.view
    if (!prev || prev.scrollX !== view.scrollX || prev.scrollY !== view.scrollY || prev.zoom !== view.zoom) {
      doc.view = view
    }
    // Shift+Alt+D (and the Theme menu) change Excalidraw's theme without the prop: keep it as the pick.
    if (appState.theme !== reportedTheme.current) {
      reportedTheme.current = appState.theme
      if (appState.theme !== theme) {
        controller.setTheme(appState.theme === 'dark' ? 'dark' : 'light')
      }
    }
    const version = appState.isLoading ? shown.current : sceneVersion(elements, appState, files)
    // Excalidraw normalizes a scene as it loads; that is not an edit, so it only sets the baseline.
    if (shown.current !== undefined && version !== shown.current) {
      doc.change(editedScene(doc.value, { elements: elements as any, appState: pickSavedAppState(appState), files }))
    }
    shown.current = version
  }

  const onLinkOpen = (element: any, event: any) => {
    event.preventDefault()
    const link = element.link
    if (!link) return
    if (isElementLink(link)) {
      apiRef.current?.scrollToContent(link, { animate: true })
      return
    }
    if (EXTERNAL_LINK.test(link)) {
      void controller.host.openExternal(link).then((ok) => {
        if (!ok) controller.toast("Couldn't open the link", 'error')
      })
    } else {
      controller.toast('Only http, https and mailto links can be opened.', 'info')
    }
  }

  const uiOptions = useMemo(
    () => ({
      canvasActions: {
        loadScene: false,
        saveToActiveFile: false,
        export: false,
        saveAsImage: false,
        toggleTheme: true,
        changeViewBackgroundColor: true,
        clearCanvas: true
      },
      tools: { image: true }
    }),
    []
  )

  const platform = controller.host.platform

  return (
    <>
      {api && <PersistedLibrary controller={controller} api={api} />}
      <Excalidraw
        key={mountKey}
        initialData={initialData as any}
        excalidrawAPI={(next) => {
          apiRef.current = next
          setApi(next)
        }}
        onChange={onChange as any}
        onLinkOpen={onLinkOpen as any}
        validateEmbeddable={false}
        aiEnabled={false}
        theme={theme}
        langCode={language as any}
        viewModeEnabled={doc.isReadOnly()}
        UIOptions={uiOptions as any}
      >
        <MainMenu>
          <MainMenu.Item onSelect={() => controller.openDialog({ type: 'export' })} shortcut={modKey(platform, 'Shift+E')}>
            Export image…
          </MainMenu.Item>
          <MainMenu.Item onSelect={() => void controller.saveActiveAs()} shortcut={modKey(platform, 'Shift+S')}>
            Save As…
          </MainMenu.Item>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme allowSystemTheme theme={preference} onSelect={controller.setTheme} />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          {pictureAvailable && !doc.isReadOnly() && <MainMenu.Separator />}
          {pictureAvailable && !doc.isReadOnly() && <PictureOptions controller={controller} tabId={tabId} />}
        </MainMenu>
        <WelcomeScreen>
          <WelcomeScreen.Hints.ToolbarHint />
          <WelcomeScreen.Hints.MenuHint>Export, search, help, theme and canvas background</WelcomeScreen.Hints.MenuHint>
          <WelcomeScreen.Hints.HelpHint />
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Logo />
            <WelcomeScreen.Center.Heading>Pick a tool and start drawing</WelcomeScreen.Center.Heading>
          </WelcomeScreen.Center>
        </WelcomeScreen>
      </Excalidraw>
    </>
  )
}

// Re-export for the session tests / other modules that want Excalidraw's serializer.
export { serializeAsJSON, getNonDeletedElements }
