// Scene JSON parsing and `source` preservation.
// Ported from the Orca Excalidraw plugin (stablyai/orca-plugins, plugins/excalidraw,
// build/src/excalidraw-scene.js, MIT), after stablyai/orca#27413.

export const EMPTY_EXCALIDRAW_SCENE = '{"type":"excalidraw"}'

/** Canvas settings written to files. Selection, scroll and zoom never reach a file. */
export const SAVED_APP_STATE = ['viewBackgroundColor', 'gridModeEnabled', 'gridSize', 'gridStep'] as const
export type SavedAppStateKey = (typeof SAVED_APP_STATE)[number]

export type AppState = Record<string, unknown>

export type RawElement = {
  id: string
  type: string
  version: number
  versionNonce: number
  isDeleted?: boolean
  [key: string]: unknown
}

export type BinaryFileData = Record<string, unknown>

export function pickSavedAppState(appState: AppState = {}): AppState {
  const picked: AppState = {}
  for (const key of SAVED_APP_STATE) {
    if (key in appState) {
      picked[key] = appState[key]
    }
  }
  return picked
}

/**
 * Parses a `.excalidraw` document; an empty file is a blank scene. Throws a readable Error otherwise,
 * about `subject` (the file, or the scene an image embeds), so the message reaches the error panel.
 */
export function parseExcalidrawScene(text: string, subject = 'the file'): { data: Record<string, any>; source?: string } {
  let data: unknown
  try {
    data = JSON.parse(text.trim() === '' ? EMPTY_EXCALIDRAW_SCENE : text)
  } catch (error) {
    throw new Error(`${subject} is not valid JSON (${(error as Error).message})`)
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data) || (data as any).type !== 'excalidraw') {
    throw new Error(`${subject} is not an Excalidraw scene (expected "type": "excalidraw")`)
  }
  const scene = data as Record<string, any>
  if (scene.elements !== undefined && !Array.isArray(scene.elements)) {
    throw new Error('"elements" must be an array')
  }
  return { data: scene, source: typeof scene.source === 'string' ? scene.source : undefined }
}

/** Restores the file's original `source` so saving from flowdraw does not rewrite it. */
export function withExcalidrawSceneSource(json: string, source: string | undefined): string {
  if (source === undefined) {
    return json
  }
  return JSON.stringify({ ...JSON.parse(json), source }, null, 2)
}
