// Converting a scene when a file is renamed / saved as another Excalidraw format
// (docs/03-file-formats.md §7.4).
import { pickSavedAppState, type Look, type Scene, type SceneFormat } from '@flowdraw/core'

export function convertScene(value: Scene, from: SceneFormat, to: SceneFormat, sourceLook?: Look): Scene {
  if (from === to) return value
  // Obsidian-only appState (e.g. its saved zoom) lives in notes; JSON and images keep saved keys only.
  const appState = from === 'markdown' ? pickSavedAppState(value.appState) : value.appState
  const base = {
    elements: value.elements,
    files: value.files,
    ...(value.source !== undefined ? { source: value.source } : {})
  }
  if (to === 'markdown') {
    return { format: 'markdown', ...base, appState: pickSavedAppState(value.appState), markdown: '', compressed: true }
  }
  if (to === 'svg' || to === 'png') {
    return {
      format: to,
      ...base,
      appState,
      image: null,
      stale: true,
      ...(sourceLook ? { look: sourceLook } : {})
    }
  }
  return { format: 'json', ...base, appState }
}
