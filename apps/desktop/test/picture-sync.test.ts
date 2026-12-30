// Picture sync tests: ported from the Orca Excalidraw plugin's build/test/excalidraw-image.test.mjs
// session cases (MIT), driving PictureSync with small idle/budget values and an injected renderer.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  embedSvgScene,
  readSvgScene,
  type FileContent,
  type Scene,
  type Serializer
} from '@flowdraw/core'
import { PictureSync, type PictureRender } from '../src/doc/picture-sync'
import { TestHost, element, openTestSession, sceneJson, serialize, tick } from './helpers'
import type { DocSession } from '../src/doc/session'

const fixture = readFileSync(new URL('../../../packages/core/test/fixtures/light-2x.excalidraw.svg', import.meta.url), 'utf8')
const SVG_PATH = '/w/pic.excalidraw.svg'
const drawnSvg = (mark: string) => `<svg xmlns="http://www.w3.org/2000/svg" data-drawn="${mark}"><metadata></metadata></svg>`
const ids = (json: string) => JSON.parse(json).elements.map((e: any) => e.id)

function openPicture(
  host: TestHost,
  content: FileContent,
  opts: { render: PictureRender; idleMs?: number; budgetMs?: number; hostMs?: number; onError?: (e: Error) => void; autoSave?: { enabled: boolean; delayMs: number }; serialize?: Serializer }
) {
  const h = openTestSession(host, { path: SVG_PATH, format: 'svg', content, autoSave: opts.autoSave, serialize: opts.serialize })
  const errors: Error[] = []
  const picture = new PictureSync({
    render: opts.render,
    onError: opts.onError ?? ((e) => errors.push(e)),
    idleMs: opts.idleMs ?? 5,
    budgetMs: opts.budgetMs ?? 800,
    hostMs: opts.hostMs ?? 0
  })
  h.session.picture = picture
  picture.attach(h.session)
  return { ...h, picture, errors }
}

const svgFile = (scene: Scene): FileContent => ({ kind: 'text', text: embedSvgScene(drawnSvg('initial'), JSON.stringify({ type: 'excalidraw', version: 2, source: 'local', elements: scene.elements, appState: scene.appState, files: scene.files })) })

describe('PictureSync', () => {
  it('draws the picture again once the canvas is idle, then sends it', async () => {
    const host = new TestHost()
    const drawn: string[][] = []
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async (scene) => {
        drawn.push(scene.elements.map((e) => e.id))
        return drawnSvg(String(drawn.length))
      },
      idleMs: 5
    })
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any], stale: true })
    h.picture.schedule()
    h.session.change({ ...h.session.value, elements: [element('a', 2, 2) as any], stale: true })
    h.picture.schedule()
    await tick(40)
    await h.session.commitNow()
    expect(drawn).toEqual([['a']])
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="1"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])
    expect(h.session.value.stale).toBe(false)
  })

  it('a save draws the picture at once, and does not wait past its deadline; a slow picture lands afterwards', async () => {
    const host = new TestHost()
    let delayMs = 0
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async () => {
        await tick(delayMs)
        return drawnSvg(`drawn-${delayMs}`)
      },
      idleMs: 60_000,
      budgetMs: 200
    })
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any], stale: true })
    h.picture.schedule()
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="drawn-0"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])

    // A slow picture: the save goes ahead with the new scene in the old picture.
    delayMs = 500
    h.session.change({ ...h.session.value, elements: [element('b', 1, 1) as any], stale: true })
    h.picture.schedule()
    const started = Date.now()
    await h.session.save()
    expect(Date.now() - started).toBeLessThan(450)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['b'])
    expect(host.text(SVG_PATH)).not.toMatch(/drawn-500/)
    expect(h.session.dirty).toBe(false)
    // It still lands afterwards, as a new edit, and the next save writes it.
    await tick(560)
    expect(h.session.dirty).toBe(true)
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="drawn-500"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['b'])
    expect(h.session.dirty).toBe(false)
  })

  it('a save leaves the picture out when drawing it would not fit in the budget; it is sent after the save', async () => {
    const host = new TestHost()
    const slowSerialize: Serializer = (scene) => {
      const until = Date.now() + 60
      while (Date.now() < until) {
        // busy encode
      }
      return serialize(scene)
    }
    // Budget 180 ms: encode 60 + 60 leaves ~60 for a 120 ms draw, so the save proceeds without it.
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async () => {
        await tick(120)
        return drawnSvg('late')
      },
      idleMs: 60_000,
      budgetMs: 180,
      serialize: slowSerialize
    })
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any], stale: true })
    h.picture.schedule()
    await h.session.save()
    expect(host.writes.length).toBe(1)
    expect(host.text(SVG_PATH)).not.toMatch(/data-drawn="late"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])
    // The picture is drawn once the canvas is idle, and sent after the save as a new edit.
    await tick(260)
    expect(h.session.dirty).toBe(true)
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="late"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])
  })

  it('a picture that fails to draw is reported once, and the scene still saves', async () => {
    const host = new TestHost()
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async () => {
        throw new Error('no canvas')
      },
      idleMs: 5
    })
    h.session.change({ ...h.session.value, elements: [element('a', 1, 1) as any], stale: true })
    h.picture.schedule()
    await tick(30)
    await h.session.save()
    await h.session.save()
    expect(h.errors.map((e) => e.message)).toEqual(['no canvas'])
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])
  })

  it('a merge keeps the outside picture and marks it for drawing again', async () => {
    const host = new TestHost()
    const outsideText = embedSvgScene(
      fixture,
      sceneJson([element('box', 1, 1), element('dot', 1, 1), element('agent', 1, 1)])
    )
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async () => drawnSvg('merged'),
      idleMs: 5
    })
    host.outsideWrite(SVG_PATH, { kind: 'text', text: outsideText })
    h.session.change({ ...h.session.value, elements: [...h.session.value.elements, element('mine', 1, 1) as any], stale: true })
    await h.session.handleOutsideChange()
    const replaced = h.replaced.at(-1) as Scene
    expect(ids(JSON.stringify({ elements: replaced.elements }))).toEqual(['box', 'dot', 'agent', 'mine'])
    expect(replaced.stale).toBe(true)
    expect(replaced.image).toBe(outsideText)
    await tick(40)
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="merged"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['box', 'dot', 'agent', 'mine'])
  })

  it('a renamed file (scene JSON in an .excalidraw.svg) is drawn once open, so saving writes SVG', async () => {
    const host = new TestHost()
    const h = openPicture(host, { kind: 'text', text: sceneJson([element('a', 1, 1)]) }, {
      render: async () => drawnSvg('converted'),
      idleMs: 5
    })
    expect(h.session.value.stale).toBe(true)
    expect(h.session.value.image).toBeNull()
    await tick(40)
    await h.session.save()
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="converted"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['a'])
    expect(h.session.value.stale).toBe(false)
  })

  it('auto-save writes the redrawn picture after an edit', async () => {
    const host = new TestHost()
    const h = openPicture(host, { kind: 'text', text: fixture }, {
      render: async () => drawnSvg('auto'),
      idleMs: 5,
      autoSave: { enabled: true, delayMs: 30 }
    })
    h.session.change({ ...h.session.value, elements: [element('auto', 1, 1) as any], stale: true })
    h.picture.schedule()
    await tick(360)
    expect(host.text(SVG_PATH)).toMatch(/data-drawn="auto"/)
    expect(ids(readSvgScene(host.text(SVG_PATH)))).toEqual(['auto'])
    expect(h.session.dirty).toBe(false)
  })
})

// Type-only usage guard for the session type import.
export type _Session = DocSession
