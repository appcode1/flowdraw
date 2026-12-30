// Real-desktop smoke test: launches the built Tauri executable with WebView2 remote debugging, attaches
// over CDP with Playwright and exercises the Rust host: open workspace + file, draw, auto-save
// (atomic write over IPC), outside modification via the real file watcher → merge → Ctrl+S,
// an .excalidraw.svg with embedded scene → draw → picture redraw + save. Requires the release exe.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(here, '..')
const shots = path.join(here, 'screenshots')
mkdirSync(shots, { recursive: true })
// Defaults to the cargo target exe; set FLOWDRAW_EXE to test another copy (e.g. the release folder's,
// which needs WebView2Loader.dll beside it).
const exe = process.env.FLOWDRAW_EXE ?? path.join(appDir, 'src-tauri', 'target', 'release', 'flowdraw.exe')
const fixtureSvg = path.resolve(appDir, '..', '..', 'packages', 'core', 'test', 'fixtures', 'light-2x.excalidraw.svg')
const sandbox = path.join('C:/Users/xbq/AppData/Local/Temp/opencode', 'flowdraw-e2e')
const PORT = 9333

if (!existsSync(exe)) {
  console.error('release exe not found:', exe)
  process.exit(1)
}

rmSync(sandbox, { recursive: true, force: true })
mkdirSync(sandbox, { recursive: true })
const smokePath = path.join(sandbox, 'smoke.excalidraw')
const svgPath = path.join(sandbox, 'pic.excalidraw.svg')
const rect = (id, x, y, w, h, index, extra = {}) => ({
  id, type: 'rectangle', x, y, width: w, height: h, angle: 0, strokeColor: '#1e1e1e', backgroundColor: '#a5d8ff', fillStyle: 'solid',
  strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, index, roundness: { type: 3 },
  seed: 123456, version: 1, versionNonce: 1001, isDeleted: false, boundElements: [], updated: 1767000000000, link: null, locked: false, ...extra
})
writeFileSync(smokePath, JSON.stringify({ type: 'excalidraw', version: 2, source: 'https://example.com/smoke', elements: [rect('seed-1', 120, 140, 180, 90, 'a0')], appState: { viewBackgroundColor: '#ffffff', gridSize: null }, files: {} }, null, 2))
copyFileSync(fixtureSvg, svgPath)

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, timeout = 10000, step = 150) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const v = await fn()
      if (v) return v
    } catch {
      // keep polling
    }
    await sleep(step)
  }
  return false
}

let child
let browser
let failed = false
try {
  child = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` }, stdio: 'ignore' })
  const version = await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(), 20000, 300)
  if (!version) throw new Error('WebView2 remote debugging endpoint did not come up')
  await sleep(1500)
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const context = browser.contexts()[0]
  const page = await waitFor(() => context.pages().find((p) => !p.url().startsWith('devtools://')), 10000, 200)
  if (!page) throw new Error('no webview page found over CDP')
  const consoleErrors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Permissions policy violation: unload|Failed to use workers for subsetting/.test(msg.text())) consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))

  const ready = await waitFor(() => page.evaluate(() => Boolean(window.__flowdraw) && Boolean(document.querySelector('.app'))), 15000, 200)
  check('Tauri app starts, React mounts and the Tauri host is active', ready && (await page.evaluate(() => window.__flowdraw.host.kind)) === 'tauri', await page.evaluate(() => location.href))
  await sleep(600)
  check('CSP allows the app shell and Excalidraw assets (no console errors at start)', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
  await page.screenshot({ path: path.join(shots, 'desktop-01-start.png') })

  // Open the sandbox folder through the real workspace_add + workspace_list commands.
  await page.evaluate((dir) => window.__flowdraw.openWorkspace(dir), sandbox)
  const treeOk = await waitFor(() => page.locator('.tree-row.file').count().then((n) => n >= 2), 8000)
  check('workspace_list shows the folder’s drawings in the tree', treeOk, await page.locator('.tree-row.file').allTextContents().then((a) => a.join(', ')))

  // Open smoke.excalidraw (fs_read) and wait for the canvas.
  await page.evaluate((p) => window.__flowdraw.openPath(p), smokePath)
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 25000 })
  await sleep(1500)
  const opened = await page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    return { format: s.format, count: s.value.elements.length, source: s.value.source, dirty: s.dirty }
  })
  check('fs_read opens the drawing with its elements and source', opened.format === 'json' && opened.count === 1 && opened.source === 'https://example.com/smoke' && opened.dirty === false, JSON.stringify(opened))
  check('Excalidraw fonts load from bundled assets under CSP', await page.evaluate(() => document.fonts.size > 0 || document.fonts.status === 'loaded'))

  const box = await page.locator('.canvas-wrap').boundingBox()
  const draw = async (key, fx, fy, w, h) => {
    const x = box.x + box.width * fx
    const y = box.y + box.height * fy
    await page.keyboard.press(key)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + w, y + h, { steps: 10 })
    await page.mouse.up()
  }
  await page.mouse.click(box.x + 110, box.y + 110)
  await draw('r', 0.42, 0.42, 160, 80)
  await sleep(500)
  check('canvas edit marks the tab dirty', await page.evaluate(() => window.__flowdraw.getEntry(window.__flowdraw.active()).session.dirty === true))
  const autoSaved = await waitFor(() => {
    try {
      return JSON.parse(readFileSync(smokePath, 'utf8')).elements.length === 2
    } catch {
      return false
    }
  }, 6000)
  check('auto-save writes the drawing to disk via atomic IPC write', Boolean(autoSaved))
  const disk1 = JSON.parse(readFileSync(smokePath, 'utf8'))
  check('written file keeps its original source and both elements', disk1.source === 'https://example.com/smoke' && disk1.elements.length === 2, disk1.elements.map((e) => e.id).join(','))
  await sleep(300)
  check('own write does not trigger an outside-change reload (clean after auto-save)', await page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    return s.dirty === false && s.value.elements.length === 2
  }))

  // External modification from outside the app → real watcher → merge with a local edit.
  await draw('r', 0.62, 0.6, 150, 70)
  await sleep(120)
  const externalScene = JSON.parse(readFileSync(smokePath, 'utf8'))
  externalScene.elements.push(rect('agent-1', 640, 200, 150, 80, 'b00', { seed: 777, backgroundColor: '#b2f2bb' }))
  writeFileSync(smokePath, JSON.stringify(externalScene, null, 2))
  const merged = await waitFor(() => page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    const ids = s.value.elements.map((e) => e.id)
    return ids.includes('agent-1') && ids.includes('seed-1') && s.value.elements.length === 4
  }), 8000)
  check('watcher delivers the outside write and the dirty canvas merges by element', merged, await page.evaluate(() => JSON.stringify(window.__flowdraw.getEntry(window.__flowdraw.active()).session.value.elements.map((e) => e.id))))
  const mergedSaved = await waitFor(() => {
    const scene = JSON.parse(readFileSync(smokePath, 'utf8'))
    return scene.elements.length === 4 && scene.elements.some((e) => e.id === 'agent-1') && scene.elements.filter((e) => e.id !== 'agent-1' && e.id !== 'seed-1').length === 2
  }, 8000)
  check('merged result reaches disk (auto-save or Ctrl+S) with outside and local changes', Boolean(mergedSaved), JSON.parse(readFileSync(smokePath, 'utf8')).elements.map((e) => e.id).join(','))
  await page.screenshot({ path: path.join(shots, 'desktop-02-merged.png') })

  // SVG image document: decode embedded scene (fs_read text), edit, picture is redrawn with Excalidraw's exporter and saved.
  const beforeSvg = readFileSync(svgPath, 'utf8')
  await page.evaluate((p) => window.__flowdraw.openPath(p), svgPath)
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 25000 })
  await sleep(1600)
  const svgInfo = await page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    return { format: s.format, count: s.value.elements.length, stale: s.value.stale, ids: s.value.elements.map((e) => e.id) }
  })
  check('fs_read + decodeImageScene opens the embedded SVG scene', svgInfo.format === 'svg' && svgInfo.count === 2 && svgInfo.ids.join(',') === 'box,dot' && svgInfo.stale === false, JSON.stringify(svgInfo))
  await page.mouse.click(box.x + 110, box.y + 110)
  await draw('o', 0.5, 0.66, 120, 70)
  await sleep(600)
  const pictureDone = await waitFor(() => page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    return s.value.elements.length === 3 && s.value.stale === false && s.dirty === false && !s.saving
  }), 12000, 250)
  const afterSvg = readFileSync(svgPath, 'utf8')
  check('SVG picture is redrawn by the real Excalidraw exporter and auto-saved', Boolean(pictureDone) && afterSvg.startsWith('<svg') && afterSvg.includes('payload-start') && afterSvg !== beforeSvg && afterSvg.length > 1000, `${beforeSvg.length} → ${afterSvg.length} bytes`)
  await sleep(400)
  await page.screenshot({ path: path.join(shots, 'desktop-03-svg-image.png') })

  check('no console errors / CSP violations during the desktop session', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (error) {
  failed = true
  console.error('DESKTOP E2E ERROR:', error)
} finally {
  await browser?.close().catch(() => {})
  try {
    child?.kill()
  } catch {
    // ignore
  }
  const failedCount = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failedCount}/${results.length} desktop checks passed`)
  if (failed || failedCount > 0) process.exit(1)
}
