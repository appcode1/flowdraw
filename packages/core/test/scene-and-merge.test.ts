// Ported merge/decode cases from the Orca Excalidraw plugin's build/test/scene-sync.test.mjs (MIT)
// plus flowdraw additions: truth table, paths, theme, templates.
import { describe, expect, it } from 'vitest'
import {
  decodeScene,
  editedScene,
  effectiveTheme,
  encodeScene,
  formatOfPath,
  isLook,
  isThemePreference,
  mergeScenes,
  nextScale,
  normalizePathKey,
  pathsEqual,
  pickSavedAppState,
  readThemePreference,
  snapScale,
  drawingStem,
  untitledName,
  emptyFileFor,
  newDrawingScene,
  drawingJson,
  type Scene,
  type SceneFormat
} from '../src'

const element = (id: string, version: number, versionNonce: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'rectangle',
  version,
  versionNonce,
  ...extra
})
const scene = (elements: unknown[], appState: Record<string, unknown> = {}, source = 'https://excalidraw.com') =>
  JSON.stringify({ type: 'excalidraw', version: 2, source, elements, appState, files: {} })
const serialize = ({ elements, appState, files }: any) =>
  JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'local',
    elements: elements.filter((e: any) => !e.isDeleted),
    appState,
    files
  })
const ids = (text: string) => JSON.parse(text).elements.map((e: any) => `${e.id}@${e.version}:${e.versionNonce}`)
const decode = (text: string) => decodeScene(text) as Scene

describe('scene JSON', () => {
  it('an empty file is a blank scene and keeps no source', () => {
    const blank = decode('')
    expect(blank).toMatchObject({ format: 'json', elements: [], appState: {}, files: {} })
    expect(blank.source).toBeUndefined()
  })

  it('an edit keeps the file’s own source', () => {
    const file = decode(scene([element('a', 1, 10)], {}, 'https://example.com/app'))
    expect(file.source).toBe('https://example.com/app')
    const edited = editedScene({ ...file, elements: [...file.elements, element('b', 1, 20) as any] }, {})
    const saved = encodeScene(edited, serialize) as { kind: 'text'; text: string }
    expect(JSON.parse(saved.text).source).toBe('https://example.com/app')
    expect(ids(saved.text)).toEqual(['a@1:10', 'b@1:20'])
  })

  it('drops everything but the saved canvas settings', () => {
    const file = decode(scene([], { viewBackgroundColor: '#fff', gridSize: 20, zoom: { value: 2 }, selectedElementIds: { a: true } }))
    expect(file.appState).toEqual({ viewBackgroundColor: '#fff', gridSize: 20 })
    expect(pickSavedAppState({ zoom: 1, gridModeEnabled: true })).toEqual({ gridModeEnabled: true })
  })

  it('a file that is no drawing decodes to an error, and merging keeps the outside file', () => {
    const broken = decodeScene('{"type":"other"}') as any
    expect(broken.error).toMatch(/not an Excalidraw scene/)
    const fine = decode(scene([]))
    expect(mergeScenes(fine, broken, fine)).toBe(broken)
    expect((decodeScene('{"type":"excalidraw","elements":{}}') as any).error).toBe('"elements" must be an array')
    expect((decodeScene('{oops') as any).error).toMatch(/is not valid JSON/)
  })
})

describe('three-way merge', () => {
  it('a background change survives an outside edit that came first (bug 5)', () => {
    const base = decode(scene([element('a', 1, 10)], { viewBackgroundColor: '#ffffff', gridSize: 20 }))
    const outside = decode(scene([element('a', 1, 10), element('agent', 1, 30)], { viewBackgroundColor: '#ffffff', gridSize: 40 }))
    const mine = { ...base, appState: { ...base.appState, viewBackgroundColor: '#ffc9c9' } }
    const merged = mergeScenes(base, outside, mine) as Scene
    expect(merged.appState).toEqual({ viewBackgroundColor: '#ffc9c9', gridSize: 40 })
    const saved = encodeScene(merged, serialize) as { kind: 'text'; text: string }
    expect(ids(saved.text)).toEqual(['a@1:10', 'agent@1:30'])
  })

  it('two different edits at the same version are not taken as the same (bug 5)', () => {
    const base = decode(scene([element('a', 1, 10), element('b', 1, 11)]))
    const outside = decode(scene([element('a', 2, 99, { x: 500 }), element('b', 2, 12)]))
    const mine = {
      ...base,
      elements: [element('a', 2, 77, { x: 5 }) as any, element('b', 1, 11) as any]
    }
    const merged = mergeScenes(base, outside, mine) as Scene
    expect(merged.elements.map((e) => [e.id, e.versionNonce])).toEqual([
      ['a', 77],
      ['b', 12]
    ])
  })

  it('merging: deletions on either side, canvas settings field by field', () => {
    const base = decode(scene([element('a', 1, 1), element('b', 1, 2), element('c', 1, 3)], { gridModeEnabled: false }))
    const outside = decode(scene([element('a', 1, 1), element('c', 2, 9)], { gridModeEnabled: true }))
    const mine = {
      ...base,
      elements: [element('a', 2, 5, { isDeleted: true }) as any, element('b', 1, 2) as any, element('c', 1, 3) as any]
    }
    const merged = mergeScenes(base, outside, mine) as Scene
    // Mine deleted `a`; the outside deleted `b` (unchanged here) and edited `c` (unchanged here).
    expect(merged.elements.map((e) => `${e.id}:${e.versionNonce}`)).toEqual(['c:9'])
    expect(merged.appState).toEqual({ gridModeEnabled: true })
  })

  it('covers the full truth table', () => {
    const A = element('e', 1, 1)
    const A2 = element('e', 2, 2)
    const B = element('e', 2, 3)
    const del = (el: ReturnType<typeof element>) => ({ ...el, version: el.version + 1, versionNonce: el.versionNonce + 100, isDeleted: true })
    const base = decode(scene([A], {}))
    const row = (mineElements: any[], outsideElements: any[]) => {
      const mine = { ...base, elements: mineElements }
      const outside = decode(scene(outsideElements, {}))
      return (mergeScenes(base, outside, mine) as Scene).elements
    }
    // unchanged / unchanged
    expect(row([A], [A]).map((e) => e.versionNonce)).toEqual([1])
    // unchanged / outside changed
    expect(row([A], [B]).map((e) => e.versionNonce)).toEqual([3])
    // mine changed / unchanged
    expect(row([A2], [A]).map((e) => e.versionNonce)).toEqual([2])
    // both changed → mine wins
    expect(row([A2], [B]).map((e) => e.versionNonce)).toEqual([2])
    // mine deleted / unchanged → deleted
    expect(row([del(A)], [A])).toEqual([])
    // mine deleted / outside changed → deleted
    expect(row([del(A)], [B])).toEqual([])
    // mine changed / outside deleted → mine resurrects
    expect(row([A2], [del(A)]).map((e) => e.versionNonce)).toEqual([2])
    // mine unchanged / outside deleted → deleted
    expect(row([A], [del(A)])).toEqual([])
    // absent on the base: both added the same id → mine wins
    const X = element('x', 1, 7)
    const Y = element('x', 1, 8)
    expect(row([X], [Y]).map((e) => e.versionNonce)).toEqual([7])
    // mine added only
    expect(row([X], []).map((e) => e.versionNonce)).toEqual([7])
  })

  it('result ordering: outside order first, then ids only in mine; files overlay; mine look wins', () => {
    const base = decode(scene([element('a', 1, 1), element('b', 1, 2)], {}))
    const outside = { ...decode(scene([element('b', 1, 2), element('a', 1, 1)], {})), files: { f1: { v: 'out' }, f2: { v: 'out' } } } as Scene
    const mine = {
      ...base,
      elements: [element('a', 1, 1) as any, element('b', 1, 2) as any, element('c', 1, 3) as any],
      files: { f1: { v: 'mine' }, f3: { v: 'mine' } }
    } as Scene
    const merged = mergeScenes(base, outside, mine) as Scene
    expect(merged.elements.map((e) => e.id)).toEqual(['b', 'a', 'c'])
    expect(merged.files).toEqual({ f1: { v: 'mine' }, f2: { v: 'out' }, f3: { v: 'mine' } })
  })
})

describe('paths, look helpers, theme, templates', () => {
  it('resolves formats by longest suffix, case-insensitively', () => {
    expect(formatOfPath('a.excalidraw')).toBe('json')
    expect(formatOfPath('a.EXCALIDRAW.JSON')).toBe('json')
    expect(formatOfPath('A.Excalidraw.MD')).toBe('markdown')
    expect(formatOfPath('a.excalidraw.svg')).toBe('svg')
    expect(formatOfPath('a.excalidraw.png')).toBe('png')
    expect(formatOfPath('a.excalidraw.bak')).toBeNull()
    expect(formatOfPath('C:\\x\\.excalidraw')).toBeNull()
    expect(drawingStem('C:\\x\\flow.excalidraw.svg')).toBe('flow')
    expect(untitledName(['Untitled.excalidraw', 'untitled 2.excalidraw'])).toBe('Untitled 3.excalidraw')
    expect(pathsEqual('C:\\Work\\A.excalidraw', 'c:/work/a.excalidraw')).toBe(true)
    expect(normalizePathKey('/Home/A.excalidraw')).toBe('/Home/A.excalidraw')
  })

  it('look helpers', () => {
    expect(isLook({ scale: 2, background: true, dark: false })).toBe(true)
    expect(isLook({ scale: 1.5, background: true, dark: false })).toBe(false)
    expect(nextScale(1)).toBe(2)
    expect(nextScale(3)).toBe(1)
    expect(snapScale(1.9)).toBe(2)
    expect(snapScale(0.4)).toBe(1)
  })

  it('theme', () => {
    expect(isThemePreference('system')).toBe(true)
    expect(readThemePreference('sepia')).toBe('system')
    expect(effectiveTheme('system', 'dark')).toBe('dark')
    expect(effectiveTheme('light', 'dark')).toBe('light')
  })

  it('templates', () => {
    const json = JSON.parse(drawingJson('https://flowdraw.app'))
    expect(json).toEqual({
      type: 'excalidraw',
      version: 2,
      source: 'https://flowdraw.app',
      elements: [],
      appState: { gridSize: null, viewBackgroundColor: '#ffffff' },
      files: {}
    })
    expect(newDrawingScene().source).toBe('https://flowdraw.app')
    expect(emptyFileFor('markdown')).toEqual({ kind: 'text', text: '' })
    expect(emptyFileFor('png')).toEqual({ kind: 'bytes', bytes: new Uint8Array(0) })
  })
})
