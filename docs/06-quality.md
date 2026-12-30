# 06 — Quality, Testing & Delivery

## 1. Non-functional requirements

### 1.1 Performance (reference machine: 4-core laptop, 16 GB RAM, SSD; WebView2 / WKWebView / WebKitGTK)

| ID | Requirement | Target |
| --- | --- | --- |
| NFR-P1 | Cold start to interactive shell (window painted, sidebar/tabs usable) | ≤ 2.0 s; first Excalidraw canvas mounted ≤ 3.5 s (canvas JS is loaded lazily or in a preloaded chunk; Mermaid and non-active locales stay lazy) |
| NFR-P2 | Open `.excalidraw` ≤ 1 MB and show canvas | ≤ 500 ms after file read |
| NFR-P3 | Open `.excalidraw.md` compressed note ≤ 2 MB | ≤ 700 ms (decompress + parse) |
| NFR-P4 | Open `.excalidraw.png` 5 MB / `.excalidraw.svg` 2 MB including look detection | ≤ 900 ms |
| NFR-P5 | Keystroke-to-canvas latency during drag/typing on a 1 000-element scene | no main-thread task > 50 ms introduced by flowdraw code; no disk I/O on the interactive path (only debounced encode after 250 ms) |
| NFR-P6 | Commit encode (serialize + embed) for 2 000 elements | ≤ 60 ms typical; measured and logged in dev overlay |
| NFR-P7 | Merge of 5 000 elements | ≤ 100 ms |
| NFR-P8 | Idle CPU (clean or dirty, no animation) | < 1 % average over 60 s with canvas open; 0 disk writes while idle and clean |
| NFR-P9 | Memory with 10 tabs (canvases unmounted for inactive tabs) | ≤ 450 MB working set for a typical session (2 000 elements total) |
| NFR-P10 | Installer / binary size | Renderer initial bundle ≤ 3 MB gzip; each emitted asset ≤ 10 MB; installer not capped (fonts/Mermaid are lazy) |
| NFR-P11 | Renderer→Rust write of a 10 MB PNG | ≤ 150 ms overhead beyond disk time (use raw binary IPC, not base64 JSON) |

### 1.2 Reliability & data integrity

| ID | Requirement |
| --- | --- |
| NFR-R1 | **No partial files**: every write is temp-file + atomic replace (§[02](02-architecture.md) §5.4). Crash at any point leaves either old or new complete content. |
| NFR-R2 | **No silent overwrite**: writes carry `expected` snapshot; mismatch → `changed-on-disk`; outside unmergeable changes → conflict banner. |
| NFR-R3 | **No lost dirty state**: failed saves, encode errors, refused writes and failed picture renders never clear `dirty`; pending canvas edits are committed before any merge/replace comparison. |
| NFR-R4 | **Recoverable settings**: corrupt `settings/library/recent/session` JSON is moved aside, never overwritten; library has the same rescue as the plugin. |
| NFR-R5 | **Save budget**: picture sync fits inside the 800 ms budget of a 1 000 ms save window ([04](04-document-model.md) §9.4); a slow picture may only leave the picture stale, never the scene or block the save past budget. |
| NFR-R6 | **Watcher suppression**: self-writes never trigger outside-change handling (hash-based suppression + renderer hash compare); a missed suppression is harmless because the hash compare makes it a no-op. |
| NFR-R7 | **Session restore** tolerates missing/unsupported/undecodable files without failing startup. |

### 1.3 Security & privacy

| ID | Requirement |
| --- | --- |
| NFR-S1 | **Offline by default**: no HTTP(S) requests during normal operation; no telemetry, analytics, crash reporting, update checks or accounts. The only network-capable actions are user-invoked link opens in the system browser/OS. |
| NFR-S2 | **CSP** as specified in [02](02-architecture.md) §7.1: no `unsafe-eval`, no remote script/style/font/img origins, `frame-src 'none'`, `object-src 'none'`. Build scan fails on any string-evaluating code in renderer output. |
| NFR-S3 | **Least-privilege capabilities**: Tauri capability files grant only the app's own commands plus `dialog`, `opener`, `window-state`, `single-instance`, `clipboard-manager` (if used) to the main window; no `fs`, `http`, `shell-execute`, or global scope. |
| NFR-S4 | **Path authorization** in Rust (§[02](02-architecture.md) §5.2): only workspace-internal paths, paths of open documents, or dialog-returned paths are readable/writable. |
| NFR-S5 | **Link scheme allowlist** `http:`, `https:`, `mailto:` only; never navigate the webview. |
| NFR-S6 | **Embeddables/iframes** cannot load remote content (`frame-src 'none'`); draw.io/Excalidraw embeddables render as static placeholders. |
| NFR-S7 | **Dependency hygiene**: exact versions + lockfile; `cargo audit` + `pnpm audit` in CI; the plugin's pinned overrides are reviewed before first release; notices are generated and shipped. |
| NFR-S8 | No telemetry endpoints exist in the codebase; a CI check greps the renderer bundle for `http://`/`https://` fetch/XHR usage against allow-listed literals (`https://flowdraw.app` source constant, `www.w3.org` SVG namespaces, help/doc links). |

### 1.4 Compatibility

| ID | Requirement |
| --- | --- |
| NFR-C1 | Windows 10 1903+ / 11 (x64; arm64 SHOULD), macOS 12+ (universal), Linux x64 with WebKitGTK 4.1 (Ubuntu 22.04+, Fedora 38+). |
| NFR-C2 | All format acceptance cases in [03](03-file-formats.md) §9 pass on every platform in CI (core tests are platform-independent; raster/export tests run in WebKit and Chromium). |
| NFR-C3 | Webview differences isolated to `picture-render.ts` (image pixel reads, `exportToBlob`), clipboard fallback, and dialogs; each has platform-specific tests. |
| NFR-C4 | Files written by flowdraw open without warnings in Excalidraw 0.18.1 (web), Orca plugin 2.7.0 and (notes) Obsidian Excalidraw plugin — manually verified each release for the changed areas. |

### 1.5 Accessibility & i18n

| ID | Requirement |
| --- | --- |
| NFR-A1 | WCAG 2.1 AA for app chrome (contrast, focus visible, keyboard operation, labels, live regions). |
| NFR-A2 | All chrome workflows (open, switch tabs, palette, rename, close prompts, conflict resolution, settings) fully operable by keyboard alone. |
| NFR-A3 | Reduced motion honoured; no flashing content. |
| NFR-I1 | No hard-coded user-facing chrome strings in components; all through the typed message catalog. Canvas strings come from bundled Excalidraw locale chunks. |
| NFR-I2 | All UI strings support placeholders/plurals (ICU-style) in the catalog keys; new canvas language = data change. |

### 1.6 Maintainability

- `packages/core` has zero imports from React, Tauri, or Zustand; ESLint boundary rule enforces it.
- Excalidraw dist patches are centralized and fail-fast; a single adapter file (`editor/ExcalidrawEditor.tsx`) is the only place importing `@excalidraw/excalidraw` besides `picture-render.ts` and `library.ts`.
- Rust commands are thin; logic that can be pure is tested in Rust unit tests (own-write suppression, atomic write, tree filter, path authorization).

## 2. Test strategy

```
          ┌─────────────── manual compatibility lab (each release) ──────────────┐
          │ Excalidraw.com open↔save · Obsidian note open↔save · Orca open↔save  │
          └───────────────────────────────────────────────────────────────────────┘
        ┌──────────── E2E (Playwright web build w/ MemoryHost + fake FS; tauri-driver smoke) ──────────┐
        └───────────────────────────────────────────────────────────────────────────────────────────────┘
     ┌──────────── component tests (Testing Library): TabStrip, FileTree, Palette, Dialogs, Banners ─────┐
     └───────────────────────────────────────────────────────────────────────────────────────────────────┘
  ┌──────────── session tests: DocSession + PictureSync + MemoryHost + fake timers (ported plugin tests) ───┐
  └─────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 ┌──────────── core unit/property tests: scene, markdown, image, look, merge, paths, fixtures ────────────────┐
 └────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Core unit tests (Vitest, Node) — ported plugin suites + additions

| Suite | Ported from | Extra cases |
| --- | --- | --- |
| `scene.test.ts` | `scene-sync.test.mjs` parts | blank rules, all error strings, `source` keep/restore, deleted filtered |
| `obsidian-markdown.test.ts` | `obsidian-markdown.test.mjs` (all cases: compressed/plain round trip, canvas setting keeps zoom, text regeneration, `##`/`%%` in text, missing headings, 256-char CRLF chunks, blank note skeleton, unreadable block) | frontmatter-only, BOM, XML-ish text inside note, empty `## Text Elements` removed entries, `writeObsidianDrawing` idempotency |
| `excalidraw-image.test.ts` | `excalidraw-image.test.mjs` (fixtures, re-embed, CRC, non-Latin text, metadata-less SVG, error strings, look detection, noted look, blank placeholders) | `flowdraw-look` + legacy `orca-excalidraw-look`, look chunk placement before IEND, unknown chunks preserved, PNG 16-bit/odd chunk order tolerance, oversized/malformed chunk bounds |
| `merge.test.ts` | merge tests in `scene-sync.test.mjs` + `excalidraw-image.test.mjs` | full truth table (§[04](04-document-model.md) §7.5), appState per-field, files overlay, look rule, result ordering, error fallback |
| `codec.test.ts` | decode/encode dispatch from `scene-sync.test.mjs` | rename/convert matrix ([03](03-file-formats.md) §7.4), `editedScene` on all formats |
| `look.test.ts` | `picture-render.js` logic | nearest scale snapping, transparent → light, dark distance threshold, default look |
| `theme.test.ts` | `theme-preference.test.mjs` | invalid values, system→OS mapping |
| `paths.test.ts` | — | extension precedence, case-insensitivity, dedupe names (`Untitled 2.excalidraw`), relative path formatting |

**Property-based tests** (fast-check): for random valid scenes — `decode(encode(scene))` element ids/versions/deleted flags equal (ignoring transient fields); `encode(decode(encode(scene)))` is byte-stable for each format; markdown encode preserves all bytes outside Text Elements and the drawing block; PNG/ SVG re-embed is idempotent on the payload and leaves picture bytes untouched.

### 2.2 Session tests (Vitest, fake timers)

`DocSession` + `PictureSync` + `MemoryHost` reproducing the plugin's `mockEditorHost` semantics (edit commits, flush, outside replace, conflict, readOnly). Ported cases:

- `scene-sync`: opening sends nothing; edit keeps original `source`; background change survives an outside grid/element change; same-version different-nonce edits distinguished; clean outside replace; merge+resend carries both sides; deletion combinations; settings field by field; non-drawing decode error; merge keeps outside on error.
- `excalidraw-image`: idle draw coalescing + send; save draws at once and does not wait past deadline; save leaves picture out when re-encoding won't fit; failed draw reported once and scene still saved; renamed-from-other-format opens stale and draws on attach; PNG look chunk beside scene; picked look survives merge.
- `obsidian-markdown`: note flush through session creates Text Elements.
- `view-state`: kept-view validation; posting only on move.

flowdraw-specific session tests: dirty rules (untitled/clean/bound), debounce 250 ms + single-flight commit, save queue serialization, expected-snapshot mismatch → merge path, PNG outside conflict flow (keep mine / use disk / save-as-copy), deleted banner state (no auto-save), autosave timer arming/cancelling/retry, encode error keeps dirty, save failure keeps dirty and retries once after 5 s, `changed-on-disk` on write triggers read+merge.

### 2.3 Rust unit tests

Atomic write (crash-safe replacement, temp cleanup, permission preservation), guarded write mismatch, own-write suppression window, path authorization matrix (workspace-internal, open doc, dialog token, outside rejected, `..` traversal, symlink canonicalization), workspace listing filter/dedupe/skip-dirs, rename collision refusal, trash call error path, app-data corrupt-file rescue.

### 2.4 Component tests

Testing Library for TabStrip (markers, middle-click, keyboard), FileTree (ARIA tree keyboard, lazy load, context menu), CommandPalette/QuickOpen (fuzzy filter, keyboard), ExportDialog, RenameDialog validation, SettingsDialog persistence, ConflictBanner callbacks, ErrorPanel, StatusBar live text, EditorWrapper with a stubbed Excalidraw API (`onChange` baseline/theme echo logic tested with fake API as in the plugin's `onChange` rules).

### 2.5 E2E

- **Playwright against the Vite web build** with `MemoryHost` + in-page fake FS and watcher triggers (exposed test bridge). Journeys J1–J6, conflict banner flows, session restore, drag-drop handlers, palette, settings, export dialog (dialog stubbed to return a virtual path). Run on Chromium and WebKit projects.
- **tauri-driver / WebDriver smoke** per OS in CI (Windows, Linux; macOS on a hosted runner if available): launch, open folder, edit, save, autosave, external modification by test script → merge, quit → relaunch → session restored. Full file-system coverage stays manual or on a self-hosted runner.

### 2.6 Compatibility lab (manual, release checklist)

For each release: save one file of each format from flowdraw and open it in (a) Excalidraw.com 0.18.x, edit, export/save; (b) Orca desktop with plugin 2.7.0; (c) Obsidian with Excalidraw plugin for `.excalidraw.md`. Reopen results in flowdraw. Record pass/fail in the release notes. Check Dark/light, 2×, transparent PNG look retention; Text Elements in Obsidian; 8-char IDs.

## 3. Test matrix (session × format)

| Operation \ Format | json | markdown | svg | png |
| --- | --- | --- | --- | --- |
| Open valid / blank | § | § | § | § |
| Open invalid → error panel → recover on disk fix | § | § | § | § |
| Edit → commit (250 ms) → dirty | § | § | stale + idle draw + dirty | stale + idle draw + dirty |
| Ctrl+S (clean → no-op; dirty → write) | § | § | § w/ picture budget | § w/ picture budget |
| Auto-save on/off, delay setting | § | § | § | § (differs from Orca: saves) |
| Outside change while clean | reload in place | reload, appState/prose intact | reload incl. picture | reload incl. picture |
| Outside change while dirty | merge by element | merge, note fields preserved | merge, picture=outside, stale → redraw | conflict banner (no merge) |
| Outside unreadable | conflict banner | conflict banner | conflict banner | conflict banner |
| Write race `changed-on-disk` | read + merge/conflict | same | same | conflict |
| Deleted on disk (clean / dirty) | banner, no auto-recreate | same | same | same |
| Outside rename (clean → follow; dirty → banner) | § | § | § | § |
| In-app rename (same format; conversion) | matrix §7.4 | matrix §7.4 | matrix §7.4 | matrix §7.4 |
| Save As (same/other format) | § | § + drop-note confirm | § | § |
| Revert from disk | § | § | § | § |
| Export PNG/SVG via dialog | § | § | § | § |

## 4. Milestones

| Milestone | Deliverable | Exit criteria |
| --- | --- | --- |
| **M0 — Scaffold & spike** (de-risk) | Tauri 2 + Vite + React 18.3.1 + Excalidraw 0.18.1 mounts in the webview with local fonts and patches; CSP active; blank canvas draws | Draws and renders offline with zero CSP violations/network calls on Win/macOS/Linux webviews; subsetter test passes with string eval disabled; Obsidian ID patch test passes |
| **M1 — Core codecs** | `packages/core` scene/markdown/image/look/codec/merge; ported tests & fixtures green | 100 % of ported plugin tests pass; property tests pass |
| **M2 — Document session & workspace shell** | `DocSession`, `MemoryHost`, `TauriHost`, Rust fs commands, settings/session JSON, tabs, start screen, open/save/save as, autosave, export dialog | J1, J2, J6 work in E2E; dirty/autosave/save failure tests pass; atomic write tests pass |
| **M3 — Live files** | Rust watcher + own-write suppression, outside-change merge, conflict banner, deleted/rename handling, revert | J4 works; session matrix (json) passes; write-race test passes |
| **M4 — Image formats** | SVG/PNG codecs wired in editor, PictureSync + drawPicture, Picture-in-this-file, look persistence, rename-to-convert | Image session tests pass; J5 works; fixture round trips in Chromium & WebKit |
| **M5 — Obsidian notes & library/theming/language** | Markdown editor mode (data-document, IDs), Text Elements, library adapter, theme system incl. chrome, language resolution, links | J3 works; theme/library/i18n component tests pass |
| **M6 — Workspace polish & OS integration** | Sidebar tree, palette/quick open, recents, drag-drop, file associations, single instance, CLI, rename/delete/reveal, settings dialog, About/licences | U-01…U-12 pass; manual compatibility lab green; installer built on 3 OSes |
| **M7 — Hardening & 1.0** | A11y audit, perf budget verification, crash/quit prompts, docs (user README), CI matrix, release notes | All NFR targets met or deviations documented; no P0/P1 defects open |

Rough sequencing: M0–M1 are independent of the shell and can run in parallel; M2 is the critical path; M3–M5 can partly parallelize once `DocSession` and `MemoryHost` exist.

## 5. Risks & mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Excalidraw 0.18.1 dist internals differ in a future patch or upgrade breaks regex patches | Medium over time | High (build broken/behaviour) | Pin exact version; patches fail the build loudly (same `check()` discipline as the plugin); upgrade is a dedicated task re-validating every regex, the ID test and subsetter test; no auto-bump |
| Emscripten subsetter glue rewrite fragile | Low (tested) | Medium (CJK font subsetting broken) | Byte-identical subset test with string evaluation disabled; skip only if proven redundant on all webviews (not assumed) |
| WebKit (macOS/Linux) differences: `createImageBitmap` crop, `exportToBlob`, clipboard, file drop paths | Medium | Medium | Playwright WebKit project for codecs/exports; per-platform manual smoke; PNG look heuristic has noted-chunk fast path for own files; fallback canvas decode of PNG corner if `createImageBitmap` crop behaves differently |
| Watcher races / missed or duplicated self-events | Medium | High (data loss if wrong) | Snapshot guard in every write (authoritative), hash-based self-suppression, renderer hash compare; `changed-on-disk` loop tested; never overwrite on mismatch |
| Picture redraw slower than save budget for huge scenes → files stay dirty after save | Medium | Low | Designed-in (saved scene current, picture sent after save, auto-save retries); status shows "Updating picture…"; test D-09/D-10 |
| Tauri IPC binary throughput for large PNGs | Low | Medium | Raw binary IPC (no base64), perf test NFR-P11; write directly from `ArrayBuffer` |
| Obsidian Excalidraw format drift | Low | Medium | Same rule set as plugin; round-trip tests with real notes; compatibility lab each release; do not "improve" formatting beyond ported rules |
| Word "flowdraw" / identifier conflicts, `flowdraw.app` domain ownership | Low | Low | Confirm product name & domain before M6 (OQ-1, OQ-2); constant isolated in one module |
| Workspace scanning huge folders slow | Medium | Low | Lazy listing per directory, skip hidden/system dirs, hasDrawings computed in Rust on worker pool and cached; perf test with 20 k files |
| Scope creep (collaboration, AI, plugins) | Medium | Medium | Non-goals list in [01](01-product-spec.md) §3.2; roadmap below as future work |

## 6. Roadmap after 1.0 (not in v1)

- Crash-recovery drafts for untitled documents and dirty buffers (`recovery/` in app data).
- `flowdraw` CLI / local automation: `flowdraw open <file>[@element]`, `flowdraw export`, optional MCP bridge so agents can hand flowdraw structured commands while still writing files. (The file-level interoperability in [03](03-file-formats.md)/[04](04-document-model.md) is the foundation.)
- Multiple windows, split view, drag-tab-to-window.
- PDF export, "Copy as PNG/SVG" via native clipboard on all platforms, Obsidian attachment resolution, embedded-note previews.
- Auto-update with signed manifests; additional chrome locales.
- Optional "show all files" workspace mode with read-only text preview.

## 7. Open questions (resolve before the milestone noted)

| ID | Question | Needed by |
| --- | --- | --- |
| OQ-1 | Final app identifier (`app.flowdraw.desktop` placeholder) and publisher name for installers/signing | M6 |
| OQ-2 | Is `https://flowdraw.app` the real product URL for `source` (D9)? If not, choose the constant (e.g. a GitHub repo URL) — changing later does not affect existing files | M2 |
| OQ-3 | Should `.excalidraw.png` outside changes while dirty be merged by scene (flowdraw *could*, unlike Orca) instead of showing a conflict banner? Default spec: parity, banner | M3 |
| OQ-4 | Should restored tabs remember scroll/zoom across relaunch (session.json) or always start at fit-content? Default spec: fit-content | M2 |
| OQ-5 | Signing/notarization credentials and CI runners for macOS | M7 |
| OQ-6 | Should Save As to a different format switch the tab's format, or behave as "Export a copy" and keep the tab bound to the original? Default spec: switch (standard Save As); Export Image covers copies | M2 |
| OQ-7 | Minimum Windows version (WebView2 availability) and bundling of the Evergreen bootstrapper | M6 |
