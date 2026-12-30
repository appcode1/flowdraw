// Image export for the Export Image dialog: a PNG or SVG copy of the current scene, with its own
// options (scale, background, dark mode, embed scene), independent of the document's format/look.
import { MIME_TYPES, exportToBlob, exportToSvg, getNonDeletedElements } from '@excalidraw/excalidraw'
import { LOOK_PADDING, type Scene } from '@flowdraw/core'
import type { ExportOptions } from '../app/store'

export async function renderExport(scene: Scene, opts: ExportOptions): Promise<Blob> {
  const elements = getNonDeletedElements(scene.elements as any) as any
  const appState = {
    ...scene.appState,
    exportBackground: opts.background,
    exportWithDarkMode: opts.dark,
    exportScale: opts.scale,
    exportEmbedScene: opts.embedScene
  } as any
  const files = scene.files as any
  if (opts.format === 'svg') {
    const svg = await exportToSvg({ elements, appState, files, exportPadding: LOOK_PADDING })
    return new Blob([svg.outerHTML], { type: 'image/svg+xml' })
  }
  return await exportToBlob({
    elements,
    appState,
    files,
    mimeType: MIME_TYPES.png,
    exportPadding: LOOK_PADDING,
    getDimensions: (width: number, height: number) => ({ width: width * opts.scale, height: height * opts.scale, scale: opts.scale })
  })
}

/** "Save a copy" via the Export dialog when the user picks SVG and embed scene: optional helper. */
export function suggestedExportName(stem: string, format: 'png' | 'svg'): string {
  return `${stem}.${format}`
}
