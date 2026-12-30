// Draws the picture of an `.excalidraw.svg` or `.excalidraw.png` drawing as Excalidraw exports it,
// keeping the file's export options (its look): scale, background and dark mode. Excalidraw keeps
// none of them in the scene, so they are read from the picture itself, unless the person picked
// others for this file (`scene.look`). Ported from the Orca plugin's picture-render.js (MIT).
import {
  MIME_TYPES,
  exportToBlob,
  exportToSvg,
  getCommonBounds,
  getNonDeletedElements,
  restoreElements
} from '@excalidraw/excalidraw'
import {
  DEFAULT_LOOK,
  LOOK_PADDING,
  isLook,
  notePngLook,
  parseExcalidrawScene,
  readNotedPngLook,
  readPngScene,
  readPngSize,
  readSvgLook,
  snapScale,
  type Look,
  type Scene
} from '@flowdraw/core'

/** The look a new picture gets: the last one picked in any file, else Excalidraw's defaults. */
let rememberedLook: Look | null = null
export function setRememberedLook(look: unknown): void {
  rememberedLook = isLook(look) ? look : null
}
export function rememberLook(look: Look): void {
  rememberedLook = { ...look }
}
export function newLook(): Look {
  return rememberedLook ? { ...rememberedLook } : { ...DEFAULT_LOOK }
}

// Why by identity: a PNG's look takes decoding it, and each picture keeps its look.
const pngLooks = new WeakMap<object, Promise<Look>>()

function onePixelCanvas(): { canvas: OffscreenCanvas | HTMLCanvasElement; context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(1, 1)
    const context = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
    return { canvas, context }
  }
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
  return { canvas, context }
}

function pixelOfColor(color: string): Uint8ClampedArray {
  const { context } = onePixelCanvas()
  context.fillStyle = '#ffffff'
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  return context.getImageData(0, 0, 1, 1).data
}

async function cornerPixel(bytes: Uint8Array): Promise<Uint8ClampedArray> {
  const blob = new Blob([bytes as unknown as BlobPart], { type: MIME_TYPES.png })
  try {
    const bitmap = await createImageBitmap(blob, 0, 0, 1, 1)
    try {
      const { context } = onePixelCanvas()
      context.drawImage(bitmap as any, 0, 0)
      return context.getImageData(0, 0, 1, 1).data
    } finally {
      bitmap.close?.()
    }
  } catch {
    // Fallback for webviews without cropped createImageBitmap: decode via <img> and sample (0,0).
    const url = URL.createObjectURL(blob)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('Could not decode PNG'))
        image.src = url
      })
      const { context } = onePixelCanvas()
      context.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1)
      return context.getImageData(0, 0, 1, 1).data
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

/** A PNG export's look: noted in the file, or detected from its size and corner pixel. */
export async function readPngLook(bytes: Uint8Array): Promise<Look> {
  const noted = readNotedPngLook(bytes)
  if (noted) return noted
  const { width } = readPngSize(bytes)
  let scale: number = DEFAULT_LOOK.scale
  let viewBackgroundColor = '#ffffff'
  try {
    const { data } = parseExcalidrawScene(readPngScene(bytes))
    viewBackgroundColor = data.appState?.viewBackgroundColor ?? viewBackgroundColor
    const [minX, , maxX] = getCommonBounds(getNonDeletedElements(restoreElements(data.elements ?? [], null)) as any) as [number, number, number, number]
    const ratio = width / (maxX - minX + 2 * LOOK_PADDING)
    if (Number.isFinite(ratio) && ratio > 0) scale = snapScale(ratio)
  } catch {
    // A picture without a readable scene keeps the default scale.
  }
  // The top-left corner is export padding: the background, or nothing.
  const corner = await cornerPixel(bytes)
  const background = corner[3] > 0
  // Dark mode draws the background through Excalidraw's invert filter.
  const expected = pixelOfColor(viewBackgroundColor)
  const distance = Math.abs(corner[0] - expected[0]) + Math.abs(corner[1] - expected[1]) + Math.abs(corner[2] - expected[2])
  return { scale, background, dark: background && distance > 96 }
}

/** How the scene's picture is drawn: as picked for this file, as its picture was, or as new. */
export function lookOf(scene: Scene): Promise<Look> {
  if (isLook(scene.look)) {
    return Promise.resolve(scene.look)
  }
  if (!scene.image) {
    return Promise.resolve(newLook())
  }
  if (scene.format === 'svg') {
    return Promise.resolve(readSvgLook(scene.image as string))
  }
  const bytes = scene.image as Uint8Array
  let look = pngLooks.get(bytes)
  if (!look) {
    look = readPngLook(bytes).catch((error) => {
      console.error(error)
      return { ...DEFAULT_LOOK }
    })
    pngLooks.set(bytes, look)
  }
  return look
}

/** The scene's picture, without the scene: the session's encode embeds it. */
export async function drawPicture(scene: Scene): Promise<string | Uint8Array> {
  const look = await lookOf(scene)
  const elements = getNonDeletedElements(scene.elements as any) as any
  const appState = {
    ...scene.appState,
    exportBackground: look.background,
    exportWithDarkMode: look.dark,
    exportScale: look.scale,
    exportEmbedScene: false
  } as any
  if (scene.format === 'svg') {
    const svg = await exportToSvg({ elements, appState, files: scene.files as any, exportPadding: LOOK_PADDING })
    return svg.outerHTML
  }
  const blob = await exportToBlob({
    elements,
    appState,
    files: scene.files as any,
    mimeType: MIME_TYPES.png,
    exportPadding: LOOK_PADDING,
    getDimensions: (width: number, height: number) => ({ width: width * look.scale, height: height * look.scale, scale: look.scale })
  })
  const image = notePngLook(new Uint8Array(await blob.arrayBuffer()), look)
  pngLooks.set(image, Promise.resolve({ ...look }))
  return image
}
