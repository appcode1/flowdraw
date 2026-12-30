// Blank drawings. The template mirrors the Orca plugin's `templates/empty.excalidraw`.
import { decodeScene, isSceneError, type Scene } from './codec'

export const NEW_DRAWING_SOURCE = 'https://flowdraw.app'

/** A new drawing as written to disk (`.excalidraw` JSON text). */
export function drawingJson(source: string = NEW_DRAWING_SOURCE): string {
  return JSON.stringify(
    {
      type: 'excalidraw',
      version: 2,
      source,
      elements: [],
      appState: { gridSize: null, viewBackgroundColor: '#ffffff' },
      files: {}
    },
    null,
    2
  )
}

/** In-memory scene for a new untitled drawing. */
export function newDrawingScene(source: string = NEW_DRAWING_SOURCE): Scene {
  const decoded = decodeScene(drawingJson(source))
  if (isSceneError(decoded)) {
    throw new Error(decoded.error)
  }
  return decoded
}

/** Empty file contents per format, for "new file with this name". */
export function emptyFileFor(
  format: 'json' | 'markdown' | 'svg' | 'png'
): { kind: 'text'; text: string } | { kind: 'bytes'; bytes: Uint8Array } {
  if (format === 'png') return { kind: 'bytes', bytes: new Uint8Array(0) }
  return { kind: 'text', text: format === 'json' ? drawingJson() : '' }
}
