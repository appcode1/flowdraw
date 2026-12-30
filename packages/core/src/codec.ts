// Format dispatch: decode/encode scenes for every supported file format.
// Ported from the Orca Excalidraw plugin (stablyai/orca-plugins, plugins/excalidraw,
// build/src/scene-sync.js, MIT) — the document-session half lives in the desktop app.
import {
  parseExcalidrawScene,
  pickSavedAppState,
  withExcalidrawSceneSource,
  type AppState,
  type BinaryFileData,
  type RawElement
} from './scene'
import {
  BLANK_SVG,
  blankPng,
  embedPngScene,
  embedSvgScene,
  isPng,
  readPngScene,
  readSvgLook,
  readSvgScene,
  type Look
} from './image'
import { findObsidianDrawing, hasObsidianFrontmatter, readObsidianDrawing, writeObsidianDrawing } from './obsidian-markdown'

export type SceneFormat = 'json' | 'markdown' | 'svg' | 'png'
export type ContentKind = 'text' | 'bytes'

export type TextContent = { kind: 'text'; text: string }
export type BytesContent = { kind: 'bytes'; bytes: Uint8Array }
export type FileContent = TextContent | BytesContent

export interface Scene {
  format: SceneFormat
  elements: RawElement[]
  appState: AppState
  files: Record<string, BinaryFileData>
  source?: string
  /** markdown only: the note text this scene was decoded from */
  markdown?: string
  /** markdown only: whether the Drawing block uses `compressed-json` */
  compressed?: boolean
  /** svg/png only: the picture as last drawn (SVG text or PNG bytes), or null when there is none yet */
  image?: string | Uint8Array | null
  /** svg/png only: the scene changed since the picture was drawn */
  stale?: boolean
  /** svg/png only: export look picked for this file */
  look?: Look
  /** never set on a decoded scene; error results are `SceneError` */
  error?: undefined
}

export interface SceneError {
  format: SceneFormat
  error: string
}

export type DecodedScene = Scene | SceneError

export const isSceneError = (scene: DecodedScene): scene is SceneError => typeof scene.error === 'string'
export const isScene = (scene: DecodedScene): scene is Scene => typeof scene.error !== 'string'

export type Serializer = (scene: { elements: RawElement[]; appState: AppState; files: Record<string, BinaryFileData> }) => string

function sceneOf(json: string, subject?: string, keepAppState = false) {
  const { data, source } = parseExcalidrawScene(json, subject)
  const appState = keepAppState ? data.appState ?? {} : pickSavedAppState(data.appState)
  return {
    elements: (data.elements ?? []) as RawElement[],
    appState: appState as AppState,
    files: (data.files ?? {}) as Record<string, BinaryFileData>,
    source
  }
}

/**
 * Reads scene JSON or an Obsidian drawing. Callers pass `markdown: true` for `.excalidraw.md` tabs
 * (an empty note must open as a blank drawing, even though it has no drawing block yet).
 */
export function decodeScene(text: string, { markdown = false }: { markdown?: boolean } = {}): DecodedScene {
  const drawing = findObsidianDrawing(text)
  const format: SceneFormat = markdown || drawing || hasObsidianFrontmatter(text) ? 'markdown' : 'json'
  try {
    if (format === 'markdown') {
      if (!drawing && text.trim() !== '') {
        throw new Error('the Markdown note has no Drawing block')
      }
      const { json, compressed } = drawing ? readObsidianDrawing(drawing) : { json: '', compressed: true }
      return { format, ...sceneOf(json, 'the Markdown drawing', true), markdown: text, compressed }
    }
    return { format, ...sceneOf(text) }
  } catch (error) {
    return { format, error: (error as Error).message }
  }
}

const JSON_TEXT = /^\s*\{/

/**
 * A file renamed from another Excalidraw format (`.excalidraw`, or `.excalidraw.svg` to `.png`), as
 * its scene JSON and, from an SVG, its look; undefined when the file is in its own format.
 */
function renamedScene(format: 'svg' | 'png', image: string | Uint8Array): { json: string; look?: Look } | undefined {
  if (format === 'svg') {
    return JSON_TEXT.test(image as string) ? { json: image as string } : undefined
  }
  if (isPng(image as Uint8Array)) {
    return undefined
  }
  const text = new TextDecoder().decode(image as Uint8Array)
  if (JSON_TEXT.test(text)) {
    return { json: text }
  }
  return /^\s*(<\?xml[^>]*>\s*)?<svg\b/.test(text) ? { json: readSvgScene(text), look: readSvgLook(text) } : undefined
}

/**
 * An `.excalidraw.svg` (text) or `.excalidraw.png` (bytes) file as the scene it embeds, plus
 * `image`: the picture as last drawn, and `stale`: whether the scene changed since. An empty file
 * is a blank scene with no picture yet. A file renamed from another Excalidraw format opens as its
 * scene, with no picture: drawing one converts it, as a change that the next save writes.
 */
export function decodeImageScene(content: FileContent): DecodedScene {
  const format: 'svg' | 'png' = content.kind === 'bytes' ? 'png' : 'svg'
  try {
    const image: string | Uint8Array = format === 'png' ? (content as BytesContent).bytes : (content as TextContent).text
    if (format === 'png' ? (image as Uint8Array).length === 0 : (image as string).trim() === '') {
      return { format, ...sceneOf(''), image: null, stale: false }
    }
    const renamed = renamedScene(format, image)
    if (renamed) {
      return { format, ...sceneOf(renamed.json), ...(renamed.look && { look: renamed.look }), image: null, stale: true }
    }
    const json = format === 'png' ? readPngScene(image as Uint8Array) : readSvgScene(image as string)
    return { format, ...sceneOf(json, 'its embedded scene'), image, stale: false }
  } catch (error) {
    return { format, error: (error as Error).message }
  }
}

/** The file for a scene: JSON, Obsidian Markdown, or a picture with an embedded scene. */
export function encodeScene(scene: Scene, serialize: Serializer): FileContent {
  const serialized = serialize(scene)
  if (scene.format === 'markdown') {
    // Excalidraw's serializer drops settings used by Obsidian, such as its saved zoom.
    const { appState, source } = scene
    const drawing = JSON.stringify(
      { ...JSON.parse(serialized), appState, ...(source !== undefined && { source }) },
      null,
      2
    )
    return {
      kind: 'text',
      text: writeObsidianDrawing(
        { markdown: scene.markdown ?? '', compressed: scene.compressed !== false, elements: scene.elements },
        drawing
      )
    }
  }
  const json = withExcalidrawSceneSource(serialized, scene.source)
  if (scene.format === 'svg') {
    return { kind: 'text', text: embedSvgScene((scene.image as string | null | undefined) ?? BLANK_SVG, json) }
  }
  if (scene.format === 'png') {
    return { kind: 'bytes', bytes: embedPngScene((scene.image as Uint8Array | null | undefined) ?? blankPng(), json) }
  }
  return { kind: 'text', text: json }
}

/** The scene after a canvas edit: its picture, if it has one, no longer shows it. */
export function editedScene(scene: Scene, parts: Partial<Scene>): Scene {
  if (scene.format === 'markdown') {
    return { ...scene, ...parts, appState: { ...scene.appState, ...parts.appState } }
  }
  return {
    ...scene,
    ...parts,
    ...((scene.format === 'svg' || scene.format === 'png') && { stale: true })
  }
}

/** `true` when two file contents are identical bytes/text. */
export function contentEquals(a: FileContent | null, b: FileContent | null): boolean {
  if (a === null || b === null) return a === b
  if (a.kind === 'text' && b.kind === 'text') return a.text === b.text
  if (a.kind === 'bytes' && b.kind === 'bytes') {
    if (a.bytes.length !== b.bytes.length) return false
    for (let i = 0; i < a.bytes.length; i++) {
      if (a.bytes[i] !== b.bytes[i]) return false
    }
    return true
  }
  return false
}
