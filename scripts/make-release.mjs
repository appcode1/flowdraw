// Collects the Windows release artifacts into release/flowdraw-1.0.0-windows-x64/ and writes
// THIRD_PARTY_NOTICES.txt + RELEASE.md (versions, sizes, SHA-256 checksums).
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = path.join(root, 'apps', 'desktop')
const target = path.join(app, 'src-tauri', 'target', 'release')
const out = path.join(root, 'release', 'flowdraw-1.0.0-windows-x64')
mkdirSync(out, { recursive: true })

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(2)} MB`

const exe = path.join(target, 'flowdraw.exe')
if (!existsSync(exe)) {
  console.error('Missing release executable:', exe)
  process.exit(1)
}
copyFileSync(exe, path.join(out, 'flowdraw.exe'))

// The GNU-toolchain build links the WebView2 loader dynamically: flowdraw.exe needs
// WebView2Loader.dll beside it (the NSIS installer already includes the same file).
const loader = path.join(target, 'WebView2Loader.dll')
if (!existsSync(loader)) {
  console.error('Missing WebView2Loader.dll in', target)
  process.exit(1)
}
copyFileSync(loader, path.join(out, 'WebView2Loader.dll'))

const nsisDir = path.join(target, 'bundle', 'nsis')
let installer = null
if (existsSync(nsisDir)) {
  installer = readdirSync(nsisDir).find((f) => /setup.*\.exe$/i.test(f)) ?? null
  if (installer) copyFileSync(path.join(nsisDir, installer), path.join(out, installer))
}

// THIRD_PARTY_NOTICES.txt from the in-app notices text.
const noticesSource = readFileSync(path.join(app, 'src', 'app', 'notices.ts'), 'utf8')
const match = /export const NOTICES = `([\s\S]*?)`\n/.exec(noticesSource)
const notices = match ? match[1].replace(/\\`/g, '`') : 'flowdraw 1.0.0 — see package manifests for third-party licences.\n'
writeFileSync(path.join(out, 'THIRD_PARTY_NOTICES.txt'), notices)
copyFileSync(path.join(out, 'THIRD_PARTY_NOTICES.txt'), path.join(root, 'THIRD_PARTY_NOTICES.txt'))

const rows = []
const record = (label, file) => {
  const size = statSync(file).size
  rows.push(`| ${label} | \`${path.basename(file)}\` | ${mb(size)} | \`${sha256(file)}\` |`)
}
record('Desktop executable (portable — keep `WebView2Loader.dll` in the same folder)', path.join(out, 'flowdraw.exe'))
record('WebView2 loader required by the portable executable (Microsoft Edge WebView2 SDK, redistributable)', path.join(out, 'WebView2Loader.dll'))
if (installer) record('Windows installer (NSIS: per-user install, Start Menu + Desktop shortcuts, file associations; includes the WebView2 loader)', path.join(out, installer))

const zipName = 'flowdraw-1.0.0-windows-x64-portable.zip'

const releaseMd = `# flowdraw 1.0.0 — Release notes (Windows x64)

Standalone desktop app for Excalidraw drawings in local files: \`.excalidraw\`, Obsidian \`.excalidraw.md\` notes, and \`.excalidraw.svg\` / \`.excalidraw.png\` images that carry their drawing.

## What is in this folder

| Artifact | File | Size | SHA-256 |
| --- | --- | --- | --- |
${rows.join('\n')}
| Third-party notices | \`THIRD_PARTY_NOTICES.txt\` | — | — |
${zipName ? `| Portable bundle (zip with exe + WebView2Loader.dll + notices) | \`${zipName}\` | — | — |\n` : ''}
Run \`flowdraw.exe\` directly (portable — **keep \`WebView2Loader.dll\` in the same folder as \`flowdraw.exe\`**, or unzip the portable bundle and run it from there) or install with the \`…-setup.exe\` (recommended; registers the Excalidraw file associations and a Start Menu entry). Windows 10 1903+ / 11, x64, WebView2 runtime (preinstalled on Windows 11 and current Windows 10).

> If you see **“WebView2Loader.dll was not found”**, you copied only \`flowdraw.exe\` out of the folder. Copy \`WebView2Loader.dll\` next to it too, or use the installer. (The GNU-toolchain build loads WebView2 dynamically; MSVC builds link the loader statically.)

## What works (verified by automated tests + desktop E2E, see docs/07-delivery-plan.md)

- Excalidraw 0.18.1 canvas offline: shapes, arrows/bindings, text, frames, images, Mermaid-to-Excalidraw, element links, export, shape library, light/dark/system theme, canvas languages.
- Four file formats with round-trip fidelity: \`.excalidraw\` / \`.excalidraw.json\`, Obsidian \`.excalidraw.md\` (compressed-json and json blocks, frontmatter/links preserved, Text Elements regenerated, 8-char element IDs), \`.excalidraw.svg\` and \`.excalidraw.png\` with embedded scene and export look (scale/background/dark; \`flowdraw-look\` tEXt chunk, legacy Orca look chunk read).
- Save (Ctrl+S), Save As (Ctrl+Shift+S) with format conversion, auto-save (on by default, 1 000 ms, configurable) for all formats including PNG.
- Outside changes from other programs (watcher): clean documents reload in place; dirty documents are three-way merged by element ID (settings merged field by field); unmergeable cases (PNG bytes, unreadable content) show the conflict banner with Keep my version / Use disk version / Save mine as copy…; deleted-on-disk banner; write-race guard never overwrites unseen changes.
- Image documents: picture redrawn by Excalidraw's real exporter 300 ms after edits and within the 800 ms save budget; "Picture in this file" (scale 1×/2×/3×, background, dark mode); rename-to-convert between JSON/SVG/PNG/MD.
- Workspace: folder tree, tabs, start screen, recent files, command palette (Ctrl+K), quick open (Ctrl+P), session restore, settings, export dialog, keyboard shortcuts.
- Local only: strict CSP, no network requests, no telemetry; all file access goes through path-authorized Rust commands with atomic guarded writes.

## Known limitations in 1.0 (details in docs/07-delivery-plan.md §4)

- macOS/Linux builds must be produced on those platforms; this folder contains Windows x64 artifacts only. Unsigned build.
- Native macOS menu bar, roving arrow-key tree navigation, tab drag-reorder, "Copy as PNG/SVG" and clipboard fallback are not implemented; in desktop the OS drop opens files/folders (dropping an image onto the canvas to embed is browser-build only).
- External OS renames are not followed automatically; use in-app Rename (F2).
- App chrome is English only (canvas languages are selectable). No auto-update or crash-recovery drafts in v1.
- Built with Rust's GNU toolchain + MinGW-w64 linker (no MSVC build tools on the build machine); recommended to rebuild with MSVC for signed distribution.

## Build & verify from source

\`\`\`sh
pnpm install
pnpm typecheck
pnpm test                                   # core 39 + desktop 30 tests
pnpm --filter @flowdraw/desktop build
node apps/desktop/e2e/smoke.mjs             # 23 browser checks
pnpm --filter @flowdraw/desktop exec tauri build --bundles nsis
node apps/desktop/e2e/desktop-smoke.mjs     # 14 checks against the release exe
node scripts/make-release.mjs               # refresh this folder
\`\`\`

flowdraw is an independent app, not affiliated with Orca, Stably, Obsidian or Excalidraw. Excalidraw behaviours are ported from the Orca Excalidraw plugin (MIT).
`
writeFileSync(path.join(out, 'RELEASE.md'), releaseMd)

// Portable zip with exe + loader + notices + release notes (PowerShell Compress-Archive).
try {
  const { execFileSync } = await import('node:child_process')
  const zipPath = path.join(out, zipName)
  const stage = path.join(out, 'portable')
  mkdirSync(stage, { recursive: true })
  for (const f of ['flowdraw.exe', 'WebView2Loader.dll', 'THIRD_PARTY_NOTICES.txt', 'RELEASE.md']) {
    if (existsSync(path.join(out, f))) copyFileSync(path.join(out, f), path.join(stage, f))
  }
  execFileSync('powershell', ['-NoProfile', '-Command', `if (Test-Path '${zipPath}') { Remove-Item '${zipPath}' }; Compress-Archive -Path '${stage}\\*' -DestinationPath '${zipPath}'`], { stdio: 'ignore' })
  execFileSync('powershell', ['-NoProfile', '-Command', `Remove-Item -Recurse -Force '${stage}'`], { stdio: 'ignore' })
} catch {
  // zipping is optional; the folder itself is complete
}
console.log(`release folder: ${out}`)
for (const row of rows) console.log('  ' + row)
console.log('  THIRD_PARTY_NOTICES.txt and RELEASE.md written')
