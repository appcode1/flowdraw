// Path & format helpers. Pure string logic so it runs in Node tests and the renderer alike.
import type { ContentKind, SceneFormat } from './codec'

export interface FormatInfo {
  suffix: string
  format: SceneFormat
  kind: ContentKind
  /** Tab badge text. */
  badge: 'JSON' | 'MD' | 'SVG' | 'PNG'
  name: string
}

/** Longest suffix wins: `a.excalidraw.svg` is an SVG image, not an `.excalidraw` JSON. */
export const FORMAT_TABLE: readonly FormatInfo[] = [
  { suffix: '.excalidraw.md', format: 'markdown', kind: 'text', badge: 'MD', name: 'Obsidian note' },
  { suffix: '.excalidraw.svg', format: 'svg', kind: 'text', badge: 'SVG', name: 'SVG image' },
  { suffix: '.excalidraw.png', format: 'png', kind: 'bytes', badge: 'PNG', name: 'PNG image' },
  { suffix: '.excalidraw.json', format: 'json', kind: 'text', badge: 'JSON', name: 'Drawing' },
  { suffix: '.excalidraw', format: 'json', kind: 'text', badge: 'JSON', name: 'Drawing' }
]

export function formatInfoOfPath(path: string): FormatInfo | null {
  const lower = baseName(path).toLowerCase()
  for (const info of FORMAT_TABLE) {
    if (lower.endsWith(info.suffix) && lower.length > info.suffix.length) {
      return info
    }
  }
  return null
}

export function formatOfPath(path: string): SceneFormat | null {
  return formatInfoOfPath(path)?.format ?? null
}

export function isSupportedPath(path: string): boolean {
  return formatOfPath(path) !== null
}

export function contentKindOf(format: SceneFormat): ContentKind {
  return format === 'png' ? 'bytes' : 'text'
}

export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return index === -1 ? trimmed : trimmed.slice(index + 1)
}

export function dirName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '')
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (index <= 0) return trimmed.slice(0, index + 1)
  return trimmed.slice(0, index)
}

/** On-disk name with the recognized drawing suffix removed (`flow.excalidraw.svg` → `flow`). */
export function drawingStem(path: string): string {
  const name = baseName(path)
  const lower = name.toLowerCase()
  for (const info of FORMAT_TABLE) {
    if (lower.endsWith(info.suffix) && lower.length > info.suffix.length) {
      return name.slice(0, -info.suffix.length)
    }
  }
  return name
}

export function extName(path: string): string {
  const name = baseName(path)
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index + 1).toLowerCase() : ''
}

export function joinPath(dir: string, name: string): string {
  if (!dir) return name
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.replace(/[\\/]+$/, '') + sep + name
}

export function isAbsolutePath(path: string): boolean {
  return /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(path)
}

/** Normalizes separators & casing for comparisons (Windows paths are case-insensitive). */
export function normalizePathKey(path: string): string {
  const forward = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-zA-Z]:\//.test(forward) || forward.startsWith('//') ? forward.toLowerCase() : forward
}

export function pathsEqual(a: string, b: string): boolean {
  return normalizePathKey(a) === normalizePathKey(b)
}

/** `Untitled`, `Untitled 2`, … given the names already present in a folder (case-insensitive). */
export function untitledName(existingNames: Iterable<string>, stem = 'Untitled', suffix = '.excalidraw'): string {
  const taken = new Set([...existingNames].map((name) => name.toLowerCase()))
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${stem}${suffix}` : `${stem} ${n}${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}
