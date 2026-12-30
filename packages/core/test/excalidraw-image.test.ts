// Ported from the Orca Excalidraw plugin's build/test/excalidraw-image.test.mjs (MIT): the codec
// half. Picture-sync/session cases live in the desktop app tests.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import {
  BLANK_SVG,
  EXCALIDRAW_MIME,
  blankPng,
  decodeImageScene,
  embedPngScene,
  embedSvgScene,
  encodeScene,
  mergeScenes,
  notePngLook,
  readNotedPngLook,
  readPngChunks,
  readPngScene,
  readPngSize,
  readSvgLook,
  readSvgScene,
  writePngChunks,
  type Scene
} from '../src'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const svgFixture = fixture('light-2x.excalidraw.svg').toString('utf8')
const pngFixture = new Uint8Array(fixture('light-2x.excalidraw.png'))
const element = (id: string, version: number, versionNonce: number) => ({ id, type: 'rectangle', version, versionNonce })
const sceneJson = (elements: unknown[], source = 'local') =>
  JSON.stringify({ type: 'excalidraw', version: 2, source, elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} })
const elementIds = (json: string) => JSON.parse(json).elements.map((e: any) => e.id)
const serialize = ({ elements, appState, files }: any) =>
  JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'local',
    elements: elements.filter((e: any) => !e.isDeleted),
    appState,
    files
  })
const bytesOf = (text: string) => new TextEncoder().encode(text)

describe('embedded scenes in .excalidraw.svg and .excalidraw.png', () => {
  it("reads the scene of Excalidraw's own SVG and PNG exports", () => {
    for (const name of ['light-2x.excalidraw.svg', 'dark-transparent.excalidraw.svg']) {
      expect(elementIds(readSvgScene(fixture(name).toString('utf8')))).toEqual(['box', 'dot'])
    }
    for (const name of ['light-2x.excalidraw.png', 'dark-1x.excalidraw.png', 'transparent-1x.excalidraw.png']) {
      expect(elementIds(readPngScene(new Uint8Array(fixture(name))))).toEqual(['box', 'dot'])
    }
  })

  it("reads an SVG export's scale, background and dark mode", () => {
    expect(readSvgLook(svgFixture)).toEqual({ scale: 2, background: true, dark: false })
    expect(readSvgLook(fixture('dark-transparent.excalidraw.svg').toString('utf8'))).toEqual({
      scale: 1,
      background: false,
      dark: true
    })
    expect(readPngSize(pngFixture)).toEqual({ width: 2 * (340 + 20), height: 2 * (100 + 20) })
  })

  it('re-embedding replaces the scene and leaves the picture as it was', () => {
    const svg = embedSvgScene(svgFixture, sceneJson([element('new', 1, 1)]))
    expect(elementIds(readSvgScene(svg))).toEqual(['new'])
    expect(svg.match(/payload-start/g)!.length).toBe(1)
    const picture = (text: string) => text.replace(/<metadata>[^]*<\/metadata>/, '')
    expect(picture(svg)).toBe(picture(svgFixture))

    const png = embedPngScene(pngFixture, sceneJson([element('new', 1, 1)]))
    expect(elementIds(readPngScene(png))).toEqual(['new'])
    const chunks = readPngChunks(png)
    const textChunks = chunks.filter((chunk) => chunk.name === 'tEXt')
    expect(textChunks.length).toBe(1)
    // Excalidraw reads only the first tEXt chunk.
    expect(chunks[1].name).toBe('tEXt')
    expect(Buffer.from(textChunks[0].data.subarray(0, EXCALIDRAW_MIME.length)).toString('latin1')).toBe(EXCALIDRAW_MIME)
    const pixels = (bytes: Uint8Array) =>
      readPngChunks(bytes)
        .filter((chunk) => chunk.name !== 'tEXt')
        .map((chunk) => [chunk.name, [...chunk.data]])
    expect(pixels(png)).toEqual(pixels(pngFixture))
  })

  it('a written PNG has valid chunk checksums', () => {
    const png = embedPngScene(blankPng(), sceneJson([element('a', 1, 1)]))
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
    for (let at = 8; at < png.length; ) {
      const length = view.getUint32(at)
      expect(view.getUint32(at + 8 + length)).toBe(crc32(png.subarray(at + 4, at + 8 + length)))
      at += 12 + length
    }
    expect(readPngSize(png)).toEqual({ width: 1, height: 1 })
  })

  it('a scene with non-Latin text survives the round trip', () => {
    const json = sceneJson([{ ...element('a', 1, 1), type: 'text', text: 'Grüße, 世界 🎨' }])
    expect(readSvgScene(embedSvgScene(BLANK_SVG, json))).toBe(json)
    expect(readPngScene(embedPngScene(blankPng(), json))).toBe(json)
  })

  it('an SVG without a <metadata> element gets one', () => {
    const svg = embedSvgScene('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', sceneJson([]))
    expect(svg).toMatch(/^<\?xml version="1.0"\?>\n<svg xmlns="http:\/\/www.w3.org\/2000\/svg"><metadata><!-- payload-type/)
    expect(elementIds(readSvgScene(svg))).toEqual([])
    expect(elementIds(readSvgScene(embedSvgScene('<svg xmlns="http://www.w3.org/2000/svg" />', sceneJson([]))))).toEqual([])
  })

  it('images without a scene, or that are no images, decode to readable errors', () => {
    expect((decodeImageScene({ kind: 'text', text: '<svg xmlns="http://www.w3.org/2000/svg"/>' }) as any).error).toMatch(
      /no embedded Excalidraw scene/
    )
    expect((decodeImageScene({ kind: 'text', text: '<html></html>' }) as any).error).toMatch(/not an SVG image/)
    expect((decodeImageScene({ kind: 'text', text: '{"type":"other"}' }) as any).error).toMatch(/not an Excalidraw scene/)
    expect((decodeImageScene({ kind: 'bytes', bytes: new Uint8Array([1, 2, 3]) }) as any).error).toMatch(/not a PNG image/)
    expect((decodeImageScene({ kind: 'bytes', bytes: blankPng() }) as any).error).toMatch(/no embedded Excalidraw scene/)
    const damaged = svgFixture.replace(/payload-start -->[^<]{20}/, 'payload-start -->@@@@')
    expect((decodeImageScene({ kind: 'text', text: damaged }) as any).error).toMatch(/damaged/)
  })

  it('an empty image file opens as a blank drawing', () => {
    const svg = decodeImageScene({ kind: 'text', text: '' }) as Scene
    expect([svg.format, svg.image, svg.stale, svg.elements.length]).toEqual(['svg', null, false, 0])
    const png = decodeImageScene({ kind: 'bytes', bytes: new Uint8Array(0) }) as Scene
    expect([png.format, png.image, png.stale, png.elements.length]).toEqual(['png', null, false, 0])
  })

  it('editing an SVG keeps its scene source; editing a PNG keeps its size', () => {
    const svg = decodeImageScene({ kind: 'text', text: svgFixture }) as Scene
    expect(svg.format).toBe('svg')
    const svgOut = encodeScene({ ...svg, elements: [...svg.elements, element('mine', 1, 1) as any], stale: true }, serialize) as {
      kind: 'text'
      text: string
    }
    const saved = readSvgScene(svgOut.text)
    expect(elementIds(saved)).toEqual(['box', 'dot', 'mine'])
    expect(JSON.parse(saved).source).toBe(JSON.parse(readSvgScene(svgFixture)).source)

    const png = decodeImageScene({ kind: 'bytes', bytes: new Uint8Array(pngFixture) }) as Scene
    const pngOut = encodeScene({ ...png, elements: [element('only', 1, 1) as any], stale: true }, serialize) as {
      kind: 'bytes'
      bytes: Uint8Array
    }
    expect(elementIds(readPngScene(pngOut.bytes))).toEqual(['only'])
    expect(readPngSize(pngOut.bytes)).toEqual(readPngSize(pngFixture))
  })

  it("a PNG notes its look beside the scene, and Excalidraw's reader still finds the scene", () => {
    const look = { scale: 3, background: false, dark: true } as const
    expect(readNotedPngLook(pngFixture)).toBeUndefined()
    const noted = notePngLook(pngFixture, look)
    expect(readNotedPngLook(noted)).toEqual(look)
    const saved = embedPngScene(noted, sceneJson([element('a', 1, 1)]))
    expect(readNotedPngLook(saved)).toEqual(look)
    const firstText = readPngChunks(saved).find((chunk) => chunk.name === 'tEXt')!
    expect(Buffer.from(firstText.data).toString('latin1').startsWith(`${EXCALIDRAW_MIME}\0`)).toBe(true)
    expect(elementIds(readPngScene(saved))).toEqual(['a'])
    expect(readPngSize(saved)).toEqual(readPngSize(pngFixture))
  })

  it('reads a legacy orca-excalidraw-look chunk and replaces it when noting a new look', () => {
    const chunks = readPngChunks(pngFixture)
    const legacy = new TextEncoder().encode('orca-excalidraw-look\0{"scale":2,"background":true,"dark":true}')
    chunks.splice(chunks.length - 1, 0, { name: 'tEXt', data: legacy })
    const withLegacy = writePngChunks(chunks)
    expect(readNotedPngLook(withLegacy)).toEqual({ scale: 2, background: true, dark: true })
    const renoted = notePngLook(withLegacy, { scale: 1, background: false, dark: false })
    expect(readNotedPngLook(renoted)).toEqual({ scale: 1, background: false, dark: false })
    const lookChunks = readPngChunks(renoted)
      .filter((c) => c.name === 'tEXt')
      .map((c) => Buffer.from(c.data).toString('latin1'))
      .filter((text) => text.startsWith('flowdraw-look\0') || text.startsWith('orca-excalidraw-look\0'))
    expect(lookChunks.length).toBe(1)
  })

  it('a merge keeps the outside picture and marks it for drawing again', () => {
    const outsideText = embedSvgScene(svgFixture, sceneJson([element('box', 1, 1), element('dot', 1, 1), element('agent', 1, 1)]))
    const outside = decodeImageScene({ kind: 'text', text: outsideText }) as Scene
    const base = decodeImageScene({ kind: 'text', text: svgFixture }) as Scene
    const mine: Scene = { ...base, elements: [...base.elements, element('mine', 1, 1) as any], stale: true }
    const merged = mergeScenes(base, outside, mine) as Scene
    expect(merged.elements.map((e) => e.id)).toEqual(['box', 'dot', 'agent', 'mine'])
    expect(merged.stale).toBe(true)
    expect(merged.image).toBe(outsideText)
    expect((mergeScenes(base, base, base) as Scene).stale).toBe(true)
  })

  it('a look picked on this canvas survives a merge', () => {
    const base = decodeImageScene({ kind: 'text', text: svgFixture }) as Scene
    const look = { scale: 2, background: true, dark: true } as const
    expect((mergeScenes(base, base, { ...base, look }) as Scene).look).toEqual(look)
    expect((mergeScenes(base, base, base) as Scene).look).toBeUndefined()
  })

  it('a file renamed from another Excalidraw format opens as its scene, to be drawn', () => {
    const json = sceneJson([element('a', 1, 1)])
    const fromJson = decodeImageScene({ kind: 'text', text: json }) as Scene
    expect([fromJson.format, fromJson.image, fromJson.stale]).toEqual(['svg', null, true])
    expect(fromJson.elements.map((e) => e.id)).toEqual(['a'])

    const pngFromJson = decodeImageScene({ kind: 'bytes', bytes: bytesOf(json) }) as Scene
    expect([pngFromJson.format, pngFromJson.image, pngFromJson.stale]).toEqual(['png', null, true])

    const pngFromSvg = decodeImageScene({ kind: 'bytes', bytes: bytesOf(svgFixture) }) as Scene
    expect(pngFromSvg.elements.map((e) => e.id)).toEqual(['box', 'dot'])
    expect(pngFromSvg.look).toEqual(readSvgLook(svgFixture))
    expect(pngFromSvg.stale).toBe(true)
  })
})
