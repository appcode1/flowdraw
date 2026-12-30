// Demo drawings served by MemoryHost (browser mode: `pnpm dev` without Tauri). They also make the
// web build usable for the Playwright tests.
import { decodeScene, encodeScene, type FileContent, type Scene } from '@flowdraw/core'

type El = Record<string, any>

const base = (id: string, type: string, index: string, seed: number, x: number, y: number, width: number, height: number): El => ({
  id,
  type,
  x,
  y,
  width,
  height,
  angle: 0,
  strokeColor: '#1e1e1e',
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  index,
  roundness: null,
  seed,
  version: 1,
  versionNonce: 1000 + seed,
  isDeleted: false,
  boundElements: null,
  updated: 1767000000000,
  link: null,
  locked: false
})

const box = (id: string, label: string | null, x: number, y: number, w: number, h: number, color: string, seed: number, index: string): El[] => {
  const rect: El = {
    ...base(id, 'rectangle', index, seed, x, y, w, h),
    strokeColor: '#1e1e1e',
    backgroundColor: color,
    fillStyle: 'solid',
    roundness: { type: 3 },
    boundElements: label ? [{ type: 'text', id: `${id}-t` }] : []
  }
  if (!label) return [rect]
  const text: El = {
    ...base(`${id}-t`, 'text', `${index}v`, seed + 1, x + 8, y + h / 2 - 12, w - 16, 25),
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    roundness: null,
    boundElements: null,
    fontSize: 20,
    fontFamily: 5,
    text: label,
    originalText: label,
    textAlign: 'center',
    verticalAlign: 'middle',
    containerId: id,
    lineHeight: 1.25,
    baseline: 18,
    autoResize: true
  }
  return [rect, text]
}

const arrow = (id: string, x1: number, y1: number, x2: number, y2: number, seed: number, index: string, label?: string): El[] => {
  const dx = x2 - x1
  const dy = y2 - y1
  const a: El = {
    ...base(id, 'arrow', index, seed, x1, y1, Math.abs(dx), Math.abs(dy)),
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    roundness: { type: 2 },
    points: [
      [0, 0],
      [dx, dy]
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: 'arrow',
    elbowed: false
  }
  if (!label) return [a]
  const mid = { ...base(`${id}-t`, 'text', `${index}v`, seed + 1, x1 + dx / 2 - 40, y1 + dy / 2 - 26, 90, 22), fontSize: 16, fontFamily: 5, text: label, originalText: label, textAlign: 'center', verticalAlign: 'middle', containerId: id, lineHeight: 1.25, baseline: 14, autoResize: true, boundElements: null, roundness: null }
  a.boundElements = [{ type: 'text', id: `${id}-t` }]
  return [a, mid]
}

/** Valid fractional-indexing keys in ascending order: a0…az, b00…b0z, b10… */
function fractionalKeys(count: number): string[] {
  const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
  const keys: string[] = []
  for (const d of digits) keys.push(`a${d}`)
  for (let page = 0; keys.length < count; page++) {
    for (const d of digits) {
      keys.push(`b${page.toString(36)}${d}`)
      if (keys.length >= count) break
    }
  }
  return keys
}

function sceneJson(elements: El[], background = '#ffffff'): string {
  // Reassign valid, ascending fractional indexes in array order (Excalidraw rejects invalid keys).
  const keys = fractionalKeys(elements.length)
  const normalized = elements.map((element, i) => ({ ...element, index: keys[i] }))
  return JSON.stringify(
    {
      type: 'excalidraw',
      version: 2,
      source: 'https://flowdraw.app',
      elements: normalized,
      appState: { viewBackgroundColor: background, gridSize: null },
      files: {}
    },
    null,
    2
  )
}

function welcome(): string {
  const elements: El[] = [
    { ...base('title', 'text', 'a0', 1, 90, 40, 560, 45), fontSize: 36, fontFamily: 5, text: 'flowdraw — Excalidraw drawings in local files', originalText: 'flowdraw — Excalidraw drawings in local files', textAlign: 'left', verticalAlign: 'top', containerId: null, lineHeight: 1.25, baseline: 30, autoResize: true, boundElements: null, roundness: null },
    { ...base('sub', 'text', 'a1', 2, 90, 100, 640, 26), fontSize: 20, fontFamily: 5, text: 'This is a demo workspace. Edit, save, then check the file on disk.', originalText: 'This is a demo workspace. Edit, save, then check the file on disk.', textAlign: 'left', verticalAlign: 'top', containerId: null, lineHeight: 1.25, baseline: 18, autoResize: true, boundElements: null, roundness: null },
    ...box('b1', 'Draw', 90, 190, 170, 70, '#a5d8ff', 11, 'b1'),
    ...box('b2', 'Save (Ctrl+S)', 330, 190, 190, 70, '#b2f2bb', 21, 'b2'),
    ...box('b3', 'Merge outside edits', 590, 190, 220, 70, '#ffd8a8', 31, 'b3'),
    ...arrow('e1', 260, 225, 330, 225, 41, 'c1'),
    ...arrow('e2', 520, 225, 590, 225, 51, 'c2')
  ]
  return sceneJson(elements)
}

function architecture(): string {
  const elements: El[] = [
    ...box('web', 'Web app', 80, 120, 170, 70, '#a5d8ff', 101, 'a1'),
    ...box('gw', 'API gateway', 330, 120, 190, 70, '#d0bfff', 111, 'a2'),
    ...box('svc', 'Services', 610, 60, 180, 70, '#b2f2bb', 121, 'a3'),
    ...box('db', 'Database', 610, 190, 180, 70, '#ffd8a8', 131, 'a4'),
    ...arrow('ar1', 250, 155, 330, 155, 141, 'b1'),
    ...arrow('ar2', 520, 140, 610, 100, 151, 'b2'),
    ...arrow('ar3', 520, 175, 610, 220, 161, 'b3')
  ]
  return sceneJson(elements)
}

function flow(): string {
  const elements: El[] = [
    ...box('f1', 'Idea', 60, 80, 160, 70, '#ffc9c9', 201, 'a1'),
    ...box('f2', 'Sketch', 300, 80, 160, 70, '#a5d8ff', 211, 'a2'),
    ...box('f3', 'Share', 540, 80, 160, 70, '#b2f2bb', 221, 'a3'),
    ...arrow('fa1', 220, 115, 300, 115, 231, 'b1'),
    ...arrow('fa2', 460, 115, 540, 115, 241, 'b2')
  ]
  return sceneJson(elements)
}

function sprintNote(): string {
  const scene = decodeScene(architecture()) as Scene
  const compressed = scene.elements.filter((e) => e.type === 'text' || e.id === 'gw')
  const mdScene: Scene = { ...scene, format: 'markdown', markdown: '', compressed: true }
  const encoded = encodeScene({ ...mdScene, elements: compressed }, (s) => JSON.stringify({ type: 'excalidraw', version: 2, source: 'local', elements: s.elements.filter((e: any) => !e.isDeleted), appState: s.appState, files: s.files }))
  const text = (encoded as { kind: 'text'; text: string }).text
  return `---\n\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n\n---\n\n# Excalidraw Data\n\n${text.replace(/^## Text Elements\n\n/, '## Text Elements\n\n')}`
}

export const DEMO_ROOT = '/Demo'

export function seedDemoFiles(): Map<string, FileContent> {
  const files = new Map<string, FileContent>()
  files.set(`${DEMO_ROOT}/Welcome.excalidraw`, { kind: 'text', text: welcome() })
  files.set(`${DEMO_ROOT}/Architecture.excalidraw`, { kind: 'text', text: architecture() })
  files.set(`${DEMO_ROOT}/diagrams/flow.excalidraw`, { kind: 'text', text: flow() })
  files.set(`${DEMO_ROOT}/notes/Sprint 14.excalidraw.md`, { kind: 'text', text: sprintNote() })
  return files
}
