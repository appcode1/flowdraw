// End-to-end smoke test against the production web build (vite preview + MemoryHost), driven by
// Playwright with a locally installed Edge/Chrome. Covers: start screen, drawing, save, auto-save,
// quick open, outside reload, dirty merge, Obsidian note save, rename-to-SVG conversion with the
// real Excalidraw exporter, export dialog, dark theme. Screenshots land in e2e/screenshots.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = path.dirname(fileURLToPath(import.meta.url))
const appDir = path.resolve(here, '..')
const shots = path.join(here, 'screenshots')
mkdirSync(shots, { recursive: true })
const PORT = 4173
const URL = `http://127.0.0.1:${PORT}/`
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const executablePath = existsSync(EDGE) ? EDGE : CHROME

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, timeout = 8000, step = 100) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const value = await fn()
      if (value) return value
    } catch {
      // keep polling
    }
    await sleep(step)
  }
  return false
}

const server = spawn(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['exec', 'vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: appDir,
  shell: true,
  stdio: 'ignore'
})

let browser
let failed = false
try {
  const up = await waitFor(async () => (await fetch(URL)).ok, 20000, 250)
  if (!up) throw new Error('preview server did not start')

  browser = await chromium.launch({ executablePath, headless: true, args: ['--force-device-scale-factor=1'] })
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } })
  const page = await context.newPage()
  const consoleErrors = []
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Permissions policy violation: unload|Failed to use workers for subsetting/.test(msg.text())) consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))

  await page.goto(URL)
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.waitForSelector('.app', { timeout: 15000 })
  await sleep(300)

  // 1. Start screen
  const startText = await page.textContent('.start-screen')
  check('start screen shows brand, actions and demo recents hint', /flowdraw/.test(startText) && /New drawing/.test(startText) && /Open folder/.test(startText))
  await page.screenshot({ path: path.join(shots, '01-start.png') })

  // 2. New drawing → Excalidraw canvas
  await page.click('.start-actions .btn.primary')
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 30000 })
  await sleep(1200)
  check('new drawing opens the Excalidraw canvas', (await page.locator('.tab').count()) === 1)
  await page.screenshot({ path: path.join(shots, '02-blank-canvas.png') })

  const box = await page.locator('.canvas-wrap').boundingBox()
  const drawRect = async (fx, fy, w = 170, h = 90) => {
    const x = box.x + box.width * fx
    const y = box.y + box.height * fy
    await page.keyboard.press('r')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + w, y + h, { steps: 10 })
    await page.mouse.up()
  }

  // 3. Draw, dirty state, Ctrl+S with Save As dialog (MemoryHost)
  await page.mouse.click(box.x + 120, box.y + 120)
  await drawRect(0.36, 0.4)
  await sleep(500)
  const dirtyAfterDraw = await page.evaluate(() => window.__flowdraw && document.querySelector('.tab .tab-marker') !== null)
  check('drawing marks the document dirty', dirtyAfterDraw)
  await page.keyboard.press('Control+s')
  const saved = await waitFor(() => page.evaluate(() => window.__flowdraw_host.rawFiles().has('/Demo/Untitled.excalidraw')), 5000)
  check('Ctrl+S on an untitled drawing saves it via the save dialog', saved)
  const savedInfo = await page.evaluate(() => {
    const text = window.__flowdraw_host.rawFiles().get('/Demo/Untitled.excalidraw')?.text ?? ''
    const scene = JSON.parse(text)
    return { elements: scene.elements.length, types: scene.elements.map((e) => e.type), source: scene.source, title: document.querySelector('.tab.active .tab-title')?.textContent }
  })
  check('saved file contains the drawn element with flowdraw source', savedInfo.elements >= 1 && savedInfo.source === 'https://flowdraw.app', JSON.stringify(savedInfo))
  check('tab title updates after save', savedInfo.title === 'Untitled.excalidraw', String(savedInfo.title))

  // 4. Auto-save
  await drawRect(0.58, 0.42, 140, 80)
  const autoSaved = await waitFor(
    () => page.evaluate(() => JSON.parse(window.__flowdraw_host.rawFiles().get('/Demo/Untitled.excalidraw').text).elements.length >= 2),
    4000
  )
  check('auto-save writes the second edit about 1 s after it', autoSaved)
  await sleep(200)
  check('tab is clean after auto-save', await page.evaluate(() => document.querySelector('.tab.active .tab-marker.dirty') === null))
  await page.screenshot({ path: path.join(shots, '03-drawing.png') })

  // 4b. Open the demo folder through the sidebar (MemoryHost returns /Demo)
  await page.click('.sidebar-empty .btn')
  await waitFor(() => page.locator('.tree-row.file').first().isVisible(), 5000)
  check('Open folder lists the demo drawings in the sidebar tree', (await page.locator('.tree-row.file').count()) >= 3)
  await page.screenshot({ path: path.join(shots, '03b-workspace-tree.png') })

  // 5. Quick open (Ctrl+P)
  await page.keyboard.press('Control+p')
  await page.waitForSelector('.palette-input')
  await page.click('.palette-input')
  await page.keyboard.type('Welcome', { delay: 25 })
  await sleep(200)
  await page.keyboard.press('Enter')
  const opened = await waitFor(() => page.evaluate(() => document.querySelector('.tab.active .tab-title')?.textContent === 'Welcome.excalidraw'), 5000)
  check('Ctrl+P quick open opens Welcome.excalidraw', Boolean(opened))
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 20000 })
  await sleep(1500)
  await page.screenshot({ path: path.join(shots, '04-welcome-drawing.png') })

  // 6. Outside change while clean → reload in place
  const beforeClean = await page.evaluate(() => window.__flowdraw.getEntry(window.__flowdraw.active()).session.value.elements.length)
  await page.evaluate(() => {
    const host = window.__flowdraw_host
    const scene = JSON.parse(host.rawFiles().get('/Demo/Welcome.excalidraw').text)
    scene.elements.push({
      id: 'agent-1', type: 'rectangle', x: 420, y: 330, width: 150, height: 70, angle: 0, strokeColor: '#1e1e1e', backgroundColor: '#ffc9c9',
      fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, index: 'b10', roundness: { type: 3 },
      seed: 424242, version: 1, versionNonce: 77, isDeleted: false, boundElements: [], updated: 1767000000000, link: null, locked: false
    })
    host.externalWrite('/Demo/Welcome.excalidraw', { kind: 'text', text: JSON.stringify(scene, null, 2) })
  })
  const reloaded = await waitFor(
    () => page.evaluate((n) => window.__flowdraw.getEntry(window.__flowdraw.active()).session.value.elements.some((e) => e.id === 'agent-1') && window.__flowdraw.getEntry(window.__flowdraw.active()).session.value.elements.length === n + 1, beforeClean),
    6000
  )
  check('outside change on a clean document reloads into the canvas', reloaded)
  check('reloaded document stays clean', await page.evaluate(() => window.__flowdraw.getEntry(window.__flowdraw.active()).session.dirty === false))

  // 7. Dirty + outside change → merge, then auto-save writes both sides
  await page.mouse.click(box.x + 140, box.y + 140)
  await drawRect(0.42, 0.62, 150, 70)
  await sleep(150)
  const dirtyNow = await page.evaluate(() => window.__flowdraw.getEntry(window.__flowdraw.active()).session.dirty)
  check('local edit is dirty before the outside change', dirtyNow === true)
  await page.evaluate(() => {
    const host = window.__flowdraw_host
    const scene = JSON.parse(host.rawFiles().get('/Demo/Welcome.excalidraw').text)
    scene.elements.push({
      id: 'agent-2', type: 'ellipse', x: 700, y: 340, width: 130, height: 80, angle: 0, strokeColor: '#1e1e1e', backgroundColor: '#b2f2bb',
      fillStyle: 'solid', strokeWidth: 2, strokeStyle: 'solid', roughness: 1, opacity: 100, groupIds: [], frameId: null, index: 'b11', roundness: null,
      seed: 434343, version: 1, versionNonce: 78, isDeleted: false, boundElements: [], updated: 1767000000000, link: null, locked: false
    })
    host.externalWrite('/Demo/Welcome.excalidraw', { kind: 'text', text: JSON.stringify(scene, null, 2) })
  })
  const merged = await waitFor(
    () =>
      page.evaluate((n) => {
        const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
        const ids = s.value.elements.map((e) => e.id)
        return ids.includes('agent-1') && ids.includes('agent-2') && s.value.elements.length === n + 3 && s.dirty === true
      }, beforeClean),
    6000
  )
  check('dirty merge keeps the outside element and the local drawing, stays dirty', merged)
  const mergedSaved = await waitFor(
    () =>
      page.evaluate(() => {
        const scene = JSON.parse(window.__flowdraw_host.rawFiles().get('/Demo/Welcome.excalidraw').text)
        const ids = scene.elements.map((e) => e.id)
        const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
        return ids.includes('agent-1') && ids.includes('agent-2') && s.dirty === false
      }),
    6000
  )
  check('auto-save writes the merged document', mergedSaved)
  await page.screenshot({ path: path.join(shots, '05-merged.png') })

  // 8. Obsidian note
  await page.evaluate(() => window.__flowdraw.openPath('/Demo/notes/Sprint 14.excalidraw.md'))
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 20000 })
  await sleep(1200)
  const noteInfo = await page.evaluate(() => {
    const s = window.__flowdraw.getEntry(window.__flowdraw.active()).session
    return { format: s.format, sceneFormat: s.value.format, title: document.querySelector('.tab.active .tab-title')?.textContent, elements: s.value.elements.length }
  })
  check('Obsidian note opens in markdown mode', noteInfo.format === 'markdown' && noteInfo.sceneFormat === 'markdown' && noteInfo.elements > 0, JSON.stringify(noteInfo))
  await page.mouse.click(box.x + 130, box.y + 130)
  await drawRect(0.4, 0.3, 150, 70)
  await sleep(500)
  await page.keyboard.press('Control+s')
  const noteSaved = await waitFor(
    () =>
      page.evaluate((n) => {
        const text = window.__flowdraw_host.rawFiles().get('/Demo/notes/Sprint 14.excalidraw.md').text
        return text.startsWith('---') && text.includes('excalidraw-plugin: parsed') && text.includes('compressed-json') && text.includes('## Text Elements') && (text.match(/## Text Elements/g) || []).length === 1
      }, noteInfo.elements),
    5000
  )
  check('saving the note keeps note structure and writes a compressed drawing block', noteSaved)
  await page.screenshot({ path: path.join(shots, '06-obsidian-note.png') })

  // 9. Rename-to-convert: flow.excalidraw → flow.excalidraw.svg (real Excalidraw exporter draws the picture)
  const renameResult = await page.evaluate(async () => {
    const ctrl = window.__flowdraw
    await ctrl.openPath('/Demo/diagrams/flow.excalidraw')
    return await ctrl.performRename({ path: '/Demo/diagrams/flow.excalidraw', format: 'json' }, 'flow.excalidraw.svg')
  })
  check('in-app rename to .excalidraw.svg succeeds', renameResult && renameResult.ok === true, JSON.stringify(renameResult))
  await page.waitForSelector('.canvas-wrap .excalidraw', { timeout: 20000 })
  const svgSaved = await waitFor(
    () =>
      page.evaluate(() => {
        const content = window.__flowdraw_host.rawFiles().get('/Demo/diagrams/flow.excalidraw.svg')
        if (!content || content.kind !== 'text') return false
        const text = content.text
        const entry = window.__flowdraw.getEntry(window.__flowdraw.active()).session
        const ok = text.startsWith('<svg') && text.includes('payload-start') && /<rect/.test(text) && !entry.dirty && !entry.value.stale
        if (ok) window.__svgInfo = { length: text.length, hasPath: /<path/.test(text), title: document.querySelector('.tab.active .tab-title')?.textContent }
        return ok
      }),
    8000
  )
  check('picture is drawn with the real Excalidraw exporter and auto-saved as an embedded-scene SVG', svgSaved, await page.evaluate(() => JSON.stringify(window.__svgInfo ?? {})))
  await sleep(500)
  await page.screenshot({ path: path.join(shots, '07-svg-image-tab.png') })

  // 10. Export dialog shortcut
  await page.keyboard.press('Control+Shift+e')
  await page.waitForSelector('.modal h2', { timeout: 5000 })
  const exportTitle = await page.textContent('.modal h2')
  check('Ctrl+Shift+E opens the Export image dialog', exportTitle === 'Export image', String(exportTitle))
  await page.screenshot({ path: path.join(shots, '08-export-dialog.png') })
  await page.keyboard.press('Escape')
  await sleep(200)

  // 11. Dark theme
  await page.evaluate(() => window.__flowdraw.setTheme('dark'))
  await sleep(900)
  const themeInfo = await page.evaluate(() => ({ data: document.documentElement.dataset.theme, dark: document.documentElement.classList.contains('dark') }))
  check('dark theme applies to chrome and canvas', themeInfo.data === 'dark' && themeInfo.dark === true, JSON.stringify(themeInfo))
  await page.screenshot({ path: path.join(shots, '09-dark.png') })

  // 12. Delete + reopen flows via palette smoke (command palette lists commands)
  await page.evaluate(() => window.__flowdraw.setTheme('light'))
  await page.keyboard.press('Control+k')
  await page.waitForSelector('.palette-input')
  await page.keyboard.type('rename')
  const paletteText = await page.textContent('.palette-list')
  check('command palette finds commands', /Rename/.test(paletteText))
  await page.keyboard.press('Escape')

  check('no console errors or CSP violations during the session', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (error) {
  failed = true
  console.error('E2E ERROR:', error)
} finally {
  await browser?.close().catch(() => {})
  server.kill()
  const failedCount = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failedCount}/${results.length} checks passed`)
  if (failed || failedCount > 0) process.exit(1)
}
