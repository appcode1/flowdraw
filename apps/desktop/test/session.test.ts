// DocSession tests: ported from the Orca Excalidraw plugin's scene-sync / obsidian-markdown session
// cases plus flowdraw's saving, conflict, deletion and auto-save behaviour.
import { describe, expect, it } from 'vitest'
import {
  blankPng,
  decodeScene,
  embedPngScene,
  encodeScene,
  readPngScene,
  readSvgScene,
  type FileContent,
  type Scene,
  type SceneFormat
} from '@flowdraw/core'
import { convertScene } from '../src/doc/convert'
import { TestHost, element, openTestSession, sceneJson, tick } from './helpers'

const text = (value: string): FileContent => ({ kind: 'text', text: value })
const ids = (jsonText: string) => JSON.parse(jsonText).elements.map((e: any) => `${e.id}@${e.version}:${e.versionNonce}`)
const PATH = '/w/a.excalidraw'

function pngWith(elements: unknown[]): Uint8Array {
  return embedPngScene(blankPng(), sceneJson(elements))
}

describe('DocSession: basics & saving', () => {
  it('opening sends nothing, and an edit keeps the file’s own source', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)], {}, 'https://example.com/app')) })
    expect(h.session.dirty).toBe(false)
    await h.session.save()
    expect(host.writes.length).toBe(0)
    h.session.change({ ...h.session.value, elements: [...h.session.value.elements, element('b', 1, 20) as any] })
    expect(h.session.dirty).toBe(true)
    await h.session.commitNow()
    await h.session.save()
    expect(host.writes.length).toBe(1)
    expect(host.json(PATH).source).toBe('https://example.com/app')
    expect(ids(host.text(PATH))).toEqual(['a@1:10', 'b@1:20'])
    expect(h.session.dirty).toBe(false)
  })

  it('debounces commits (250 ms) and writes once on auto-save', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])), autoSave: { enabled: true, delayMs: 40 } })
    h.session.change({ ...h.session.value, elements: [element('a', 2, 11) as any] })
    h.session.change({ ...h.session.value, elements: [element('a', 3, 12) as any] })
    expect(host.writes.length).toBe(0)
    await tick(360)
    expect(host.writes.length).toBe(1)
    expect(ids(host.text(PATH))).toEqual(['a@3:12'])
    expect(h.session.dirty).toBe(false)
  })

  it('does not auto-save when auto-save is off, and saves on demand', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([])), autoSave: { enabled: false, delayMs: 20 } })
    h.session.change({ ...h.session.value, elements: [element('x', 1, 1) as any] })
    await tick(320)
    expect(host.writes.length).toBe(0)
    expect(h.session.dirty).toBe(true)
    await h.session.save()
    expect(host.writes.length).toBe(1)
  })

  it('a failed save keeps the drawing dirty, and the next save succeeds', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([])) })
    host.failNextWrite = { ok: false, reason: 'permission-denied', message: 'Permission denied' }
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any] })
    expect(await h.session.save()).toBe(false)
    expect(h.session.dirty).toBe(true)
    expect(h.session.failure).toBe('Permission denied')
    expect(h.toasts.some((t) => t.kind === 'error' && /Couldn't save/.test(t.message))).toBe(true)
    expect(await h.session.save()).toBe(true)
    expect(h.session.dirty).toBe(false)
    expect(h.session.failure).toBeNull()
    expect(host.writes.length).toBe(1)
  })

  it('commits made while a write is in flight stay dirty and are written by the next save', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([])) })
    const originalWrite = host.write.bind(host)
    let release: () => void = () => {}
    let firstCall = true
    host.write = (path, content, expected) => {
      if (firstCall) {
        firstCall = false
        return new Promise((resolve) => {
          release = () => void originalWrite(path, content, expected).then(resolve)
        })
      }
      return originalWrite(path, content, expected)
    }
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any] })
    const saving = h.session.save()
    await tick(5)
    // A new edit arrives while the write is pending.
    h.session.change({ ...h.session.value, elements: [element('a', 2, 2) as any] })
    release()
    await saving
    expect(h.session.dirty).toBe(true)
    expect(ids(host.text(PATH))).toEqual(['a@1:1'])
    await h.session.save()
    expect(ids(host.text(PATH))).toEqual(['a@2:2'])
    expect(host.writes.length).toBe(2)
    expect(h.session.dirty).toBe(false)
  })

  it('untitled documents: clean when new, dirty after an edit, Save As rebinds', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: null, content: text(sceneJson([])) })
    expect(h.session.dirty).toBe(false)
    expect(await h.session.save()).toBe(false)
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any] })
    expect(h.session.dirty).toBe(true)
    const ok = await h.session.saveAsTo('/w/Untitled.excalidraw', (scene) => scene)
    expect(ok).toBe(true)
    expect(h.session.path).toBe('/w/Untitled.excalidraw')
    expect(h.session.dirty).toBe(false)
    expect(ids(host.text('/w/Untitled.excalidraw'))).toEqual(['a@1:1'])
  })
})

describe('DocSession: outside changes & merge', () => {
  it('ignores an outside event that leaves the content identical', async () => {
    const host = new TestHost()
    const content = text(sceneJson([element('a', 1, 10)]))
    const h = openTestSession(host, { path: PATH, content })
    host.outsideWrite(PATH, text(sceneJson([element('a', 1, 10)])))
    await h.session.handleOutsideChange()
    expect(h.replaced.length).toBe(0)
    expect(h.toasts.length).toBe(0)
  })

  it('a background change survives an outside edit that came first (bug 5)', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)], { viewBackgroundColor: '#ffffff', gridSize: 20 })) })
    h.session.change({ ...h.session.value, appState: { ...h.session.value.appState, viewBackgroundColor: '#ffc9c9' } })
    // An agent adds an element and changes the grid while this canvas changes only the background.
    host.outsideWrite(PATH, text(sceneJson([element('a', 1, 10), element('agent', 1, 30)], { viewBackgroundColor: '#ffffff', gridSize: 40 })))
    await h.session.handleOutsideChange()
    expect(h.session.dirty).toBe(true)
    expect(h.replaced.length).toBe(1)
    await h.session.save()
    const saved = host.json(PATH)
    expect(saved.appState).toEqual({ viewBackgroundColor: '#ffc9c9', gridSize: 40 })
    expect(ids(host.text(PATH))).toEqual(['a@1:10', 'agent@1:30'])
    expect(host.writes.length).toBe(1)
  })

  it('two different edits at the same version are not taken as the same (bug 5)', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10), element('b', 1, 11)])) })
    // Both sides moved `a` to version 2 with different nonces; the outside also edited `b`.
    host.outsideWrite(PATH, text(sceneJson([element('a', 2, 99, { x: 500 }), element('b', 2, 12)])))
    h.session.change({ ...h.session.value, elements: [element('a', 2, 77, { x: 5 }) as any, element('b', 1, 11) as any] })
    await h.session.handleOutsideChange()
    await h.session.save()
    expect(ids(host.text(PATH))).toEqual(['a@2:77', 'b@2:12'])
  })

  it('an outside change with no unsaved edits replaces the canvas without writing', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    host.outsideWrite(PATH, text(sceneJson([element('a', 1, 10), element('c', 1, 40)])))
    await h.session.handleOutsideChange()
    expect(h.replaced.map((s: any) => s.elements.map((e: any) => e.id))).toEqual([['a', 'c']])
    expect(h.session.dirty).toBe(false)
    expect(host.writes.length).toBe(0)
    expect(h.toasts.at(-1)?.message).toBe('Reloaded from disk')
  })

  it('merging: deletions on either side, canvas settings field by field', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 1), element('b', 1, 2), element('c', 1, 3)], { gridModeEnabled: false })) })
    // Mine deletes `a`; the outside deletes `b` and edits `c`.
    h.session.change({
      ...h.session.value,
      elements: [element('a', 2, 5, { isDeleted: true }) as any, element('b', 1, 2) as any, element('c', 1, 3) as any]
    })
    host.outsideWrite(PATH, text(sceneJson([element('a', 1, 1), element('c', 2, 9)], { gridModeEnabled: true })))
    await h.session.handleOutsideChange()
    await h.session.save()
    const saved = host.json(PATH)
    expect(saved.elements.map((e: any) => `${e.id}:${e.versionNonce}`)).toEqual(['c:9'])
    expect(saved.appState).toEqual({ gridModeEnabled: true })
  })

  it('a write that loses the race (changed-on-disk) merges instead of overwriting, then saves after', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    h.session.change({ ...h.session.value, elements: [...h.session.value.elements, element('mine', 1, 60) as any] })
    await h.session.commitNow()
    // Another program rewrote the file after our last read (no watcher event delivered yet).
    host.outsideWrite(PATH, text(sceneJson([element('a', 1, 10), element('agent', 1, 70)])))
    const first = await h.session.save()
    expect(first).toBe(false) // merged result is dirty: nothing was overwritten yet
    expect(h.session.state).toBe('ready')
    expect(ids(host.text(PATH))).toEqual(['a@1:10', 'agent@1:70']) // their version still on disk
    const second = await h.session.save()
    expect(second).toBe(true)
    expect(ids(host.text(PATH))).toEqual(['a@1:10', 'agent@1:70', 'mine@1:60'])
  })

  it('an unreadable outside file while dirty opens the conflict banner; Keep my version overwrites', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    h.session.change({ ...h.session.value, elements: [element('mine', 1, 50) as any] })
    host.outsideWrite(PATH, text('{"type":"other"}'))
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('conflict')
    expect(h.session.conflict?.content).toEqual(text('{"type":"other"}'))
    expect(await h.session.resolveConflict('keepMine')).toBe(true)
    expect(h.session.state).toBe('ready')
    expect(h.session.dirty).toBe(false)
    expect(ids(host.text(PATH))).toEqual(['mine@1:50'])
  })

  it('conflict: Use disk version discards mine and loads the outside content', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    h.session.change({ ...h.session.value, elements: [element('mine', 1, 50) as any] })
    host.outsideWrite(PATH, text('not json at all'))
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('conflict')
    await h.session.resolveConflict('useDisk')
    expect(h.session.state).toBe('error')
    expect(h.session.error).toMatch(/not valid JSON/)
    // Fixing the file on disk recovers the document.
    host.outsideWrite(PATH, text(sceneJson([element('fixed', 1, 1)])))
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('ready')
    expect(h.session.value.elements.map((e) => e.id)).toEqual(['fixed'])
  })

  it('outside deletion: banner state, no silent recreate, explicit save recreates the file', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])), autoSave: { enabled: true, delayMs: 30 } })
    host.outsideDelete(PATH)
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('deleted')
    h.session.change({ ...h.session.value, elements: [element('edited', 1, 1) as any] })
    await tick(350)
    expect(host.files.has(PATH)).toBe(false) // auto-save must not resurrect it
    expect(h.session.dirty).toBe(true)
    expect(await h.session.save()).toBe(true)
    expect(h.session.state).toBe('ready')
    expect(ids(host.text(PATH))).toEqual(['edited@1:1'])
  })

  it('revertFromDisk discards local edits', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    h.session.change({ ...h.session.value, elements: [element('mine', 1, 50) as any] })
    await h.session.commitNow()
    expect(await h.session.revertFromDisk()).toBe(true)
    expect(h.session.dirty).toBe(false)
    expect(h.session.value.elements.map((e) => e.id)).toEqual(['a'])
  })
})

describe('DocSession: PNG conflict & image formats', () => {
  const PNG = '/w/pic.excalidraw.png'
  const openPng = (host: TestHost, bytes: Uint8Array) => openTestSession(host, { path: PNG, format: 'png', content: { kind: 'bytes', bytes } as FileContent })

  it('PNG outside changes never merge: conflict banner with Keep mine / Use disk', async () => {
    const host = new TestHost()
    const h = openPng(host, pngWith([element('a', 1, 1)]))
    expect(h.session.format).toBe('png')
    h.session.change({ ...h.session.value, elements: [...h.session.value.elements, element('mine', 1, 1) as any], stale: true })
    await h.session.commitNow()
    host.outsideWrite(PNG, { kind: 'bytes', bytes: pngWith([element('a', 1, 1), element('agent', 1, 1)]) })
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('conflict')
    expect(h.session.conflict?.outside && 'error' in h.session.conflict.outside).toBe(false)
    expect(await h.session.resolveConflict('keepMine')).toBe(true)
    expect(h.session.state).toBe('ready')
    const saved = host.files.get(PNG)!.content as { kind: 'bytes'; bytes: Uint8Array }
    expect(JSON.parse(readPngScene(saved.bytes)).elements.map((e: any) => e.id)).toEqual(['a', 'mine'])
  })

  it('PNG clean outside change reloads the new scene and picture', async () => {
    const host = new TestHost()
    const h = openPng(host, pngWith([element('a', 1, 1)]))
    host.outsideWrite(PNG, { kind: 'bytes', bytes: pngWith([element('a', 1, 1), element('agent', 1, 1)]) })
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('ready')
    expect(h.session.dirty).toBe(false)
    expect(h.session.value.elements.map((e) => e.id)).toEqual(['a', 'agent'])
    expect((h.replaced.at(-1) as Scene).stale).toBe(false)
  })

  it('saveAsTo converts JSON to SVG and rebinds path and format', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    const target = '/w/a.excalidraw.svg'
    const ok = await h.session.saveAsTo(target, (scene, from, to) => convertScene(scene, from, to))
    expect(ok).toBe(true)
    expect(h.session.path).toBe(target)
    expect(h.session.format).toBe('svg')
    expect(h.session.dirty).toBe(false)
    const svg = host.text(target)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(JSON.parse(readSvgScene(svg)).elements.map((e: any) => e.id)).toEqual(['a'])
    expect(h.session.value.stale).toBe(true) // picture will be drawn next
  })

  it('saveAsTo PNG → .excalidraw drops the picture and keeps the scene as JSON', async () => {
    const host = new TestHost()
    const h = openPng(host, pngWith([element('a', 1, 1), element('b', 1, 2)]))
    const ok = await h.session.saveAsTo('/w/pic.excalidraw', (scene, from, to) => convertScene(scene, from, to))
    expect(ok).toBe(true)
    expect(h.session.format).toBe('json')
    expect(host.json('/w/pic.excalidraw').elements.map((e: any) => e.id)).toEqual(['a', 'b'])
    expect(host.writes.length).toBe(1)
  })

  it('adoptConverted marks the tab dirty so the renamed file is rewritten in its new format', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: PATH, content: text(sceneJson([element('a', 1, 10)])) })
    // In-app rename to .excalidraw.svg already moved the old bytes on disk.
    const moved = await host.rename(PATH, '/w/a.excalidraw.svg')
    expect(moved.ok).toBe(true)
    const converted = convertScene(h.session.value, 'json', 'svg')
    h.session.adoptConverted('/w/a.excalidraw.svg', converted, (moved as any).snapshot)
    expect(h.session.format).toBe('svg')
    expect(h.session.dirty).toBe(true)
    expect(h.session.value.stale).toBe(true)
    await tick(300)
    await h.session.save()
    expect(host.text('/w/a.excalidraw.svg').startsWith('<svg')).toBe(true)
  })
})

describe('DocSession: markdown notes', () => {
  it('flushes edits to a new note as a valid Obsidian note', async () => {
    const host = new TestHost()
    const h = openTestSession(host, { path: '/w/note.excalidraw.md', format: 'markdown', content: text('') })
    expect(h.session.value.format).toBe('markdown')
    expect(h.session.value.compressed).toBe(true)
    await h.session.commitNow()
    expect(host.writes.length).toBe(0) // untouched blank note is not dirty
    const textElement = { id: 'text0001', type: 'text', version: 1, versionNonce: 1, text: 'Rendered', originalText: 'Test\nmultiline 🌱' }
    h.session.change({ ...h.session.value, elements: [textElement as any] })
    await h.session.commitNow()
    const out = (h.session.buffer as { kind: 'text'; text: string }).text
    expect(out).toMatch(/^---\n\nexcalidraw-plugin: parsed\n/)
    expect(out).toMatch(/## Text Elements\nTest\nmultiline 🌱 \^text0001\n\n/)
    expect(out).toMatch(/```compressed-json\n/)
    expect((decodeScene(out) as Scene).elements).toEqual([textElement])
    expect(await h.session.save()).toBe(true)
    expect(h.session.dirty).toBe(false)
    expect((decodeScene(host.text('/w/note.excalidraw.md')) as Scene).elements).toEqual([textElement])
  })

  it('merges outside note edits while local edits are unsaved, keeping note structure', async () => {
    const host = new TestHost()
    const notePath = '/w/note.excalidraw.md'
    // Start from a saved note created by a first session.
    const seed = openTestSession(host, { path: notePath, format: 'markdown', content: text('') })
    seed.session.change({ ...seed.session.value, elements: [element('a', 1, 1) as any] })
    await seed.session.save()
    const base = host.text(notePath)
    const h = openTestSession(host, { path: notePath, format: 'markdown', content: text(base) })
    h.session.change({ ...h.session.value, elements: [...h.session.value.elements, element('mine', 1, 5) as any] })
    // The outside adds an element and edits the note text by rewriting the drawing block.
    const outsideScene = { ...(decodeScene(base) as Scene), elements: [...(decodeScene(base) as Scene).elements, element('agent', 1, 6) as any] }
    const outsideText = (encodeScene(outsideScene, (s) => JSON.stringify({ type: 'excalidraw', version: 2, source: 'local', elements: s.elements.filter((e: any) => !e.isDeleted), appState: s.appState, files: s.files })) as { kind: 'text'; text: string }).text
    host.outsideWrite(notePath, text(outsideText))
    await h.session.handleOutsideChange()
    expect(h.session.state).toBe('ready')
    expect(h.session.dirty).toBe(true)
    await h.session.save()
    const saved = decodeScene(host.text(notePath)) as Scene
    expect(saved.format).toBe('markdown')
    expect(saved.elements.map((e) => e.id).sort()).toEqual(['a', 'agent', 'mine'])
    expect(host.text(notePath)).toMatch(/## Text Elements/)
  })
})

// Keep the SceneFormat import used for type-only helpers in this file.
export type _F = SceneFormat
