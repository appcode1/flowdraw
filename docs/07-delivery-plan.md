# 07 — Delivery Plan, Assignments & Status

**Release:** flowdraw 1.0.0 · Windows x64 installer + portable exe · source cross-platform (Tauri 2).
**Reference specs:** [01](01-product-spec.md) … [06](06-quality.md). **Lead:** integration, acceptance, release.

## 1. Workstreams and assignments

| ID | Owner | Scope | Primary spec refs | Deliverable in repo | Status |
| --- | --- | --- | --- | --- | --- |
| T1 | **Dev-1 — Core codecs** | Scene JSON, Obsidian notes, SVG/PNG embedded scenes, look, merge, paths, templates, theme/language helpers | [03](03-file-formats.md), [04](04-document-model.md) §7.5 | `packages/core/src/*` | ✅ Done |
| T2 | **Dev-2 — Document session** | `DocSession` (buffer, dirty, 250 ms debounce commit, save, auto-save 1 s, guarded writes, outside changes, conflict state, Keep mine / Use disk / Save As copy, deleted state, revert, rename/conversion adoption), `PictureSync` (300 ms idle draw, 800 ms flush budget, held picture), `drawPicture`/`lookOf`, export renderer | [04](04-document-model.md) §2–12, [05](05-ux-spec.md) §6 | `apps/desktop/src/doc/*` | ✅ Done |
| T3 | **Dev-3 — Tauri host (Rust)** | `fs_read`/`fs_write_text`/`fs_write_bytes` (temp+rename atomic, snapshot guard, own-write record), `fs_rename`, `fs_move_to_trash`, `fs_stat`, `workspace_add`/`workspace_list` (lazy, filtered, skip dirs, visit budget), native dialogs, `os_reveal`, `open_external` allowlist, `kv_load`/`kv_save` (corrupt-file rescue), debounced watcher + self-write suppression, single-instance, close interception, app-data dir | [02](02-architecture.md) §5–6 | `apps/desktop/src-tauri/*` | ✅ Done |
| T4 | **Dev-4 — Renderer shell & workspace UI** | HostBridge + `TauriHost` + `MemoryHost` (demo workspace), controller, zustand store, tabs, sidebar tree + recents, start screen, banners, error panel, status bar, toasts, palette/quick open, prompt/rename/export/settings/shortcuts/about/licences dialogs, keyboard shortcuts, theming, editor wrapper (Excalidraw 0.18.1, main menu, picture options, links, library, language, baseline & theme-echo rules), build-time Excalidraw patches + font/resizer prepare scripts, icon | [05](05-ux-spec.md), [02](02-architecture.md) §7 | `apps/desktop/src/*`, `apps/desktop/build/*`, `apps/desktop/scripts/*` | ✅ Done |
| T5 | **QA-1 — Automated tests** | Core unit suites ported from plugin tests + additions; session tests (write races, conflicts, deletion, autosave, markdown); picture-sync timing tests | [06](06-quality.md) §2.1–2.2 | `packages/core/test/*` (39 tests), `apps/desktop/test/*` (30 tests) | ✅ 69/69 passing |
| T6 | **QA-2 — E2E, desktop & packaging** | Browser E2E smoke against production build with Edge (23 checks + screenshots); desktop smoke over WebView2 CDP against the release exe; installers | [06](06-quality.md) §2.5, §4 | `apps/desktop/e2e/smoke.mjs`, `apps/desktop/e2e/desktop-smoke.mjs`, `apps/desktop/e2e/screenshots/*`, `apps/desktop/src-tauri/target/release/bundle/nsis/*` | ✅ (see §3) |

## 2. Integration order that was followed

`T1 → T2 → T4 (web build green) → T3 (Rust compile + link) → T4/T2 integration fixes → T5 + T6 → package NSIS → desktop smoke → release notes`.

Build environment note: no MSVC build tools were present on the build machine, so the Windows binary was compiled with Rust's `x86_64-pc-windows-gnu` toolchain and a MinGW-w64 linker (Rust 1.101, GCC 16.2 UCRT). The produced exe is a normal native Windows executable; signing and a Microsoft-recommended MSVC build remain release-engineering tasks for distribution.

## 3. Verification evidence (final run)

| Check | Command | Result |
| --- | --- | --- |
| Types | `pnpm typecheck` | ✅ core + desktop clean |
| Unit/session tests | `pnpm test` | ✅ core 39/39, desktop 30/30 |
| Web production build (incl. Excalidraw dist patches, string-eval scan, bundle) | `pnpm --filter @flowdraw/desktop build` | ✅ built (patches `font CDN fallback` + `Obsidian element IDs` applied, 3 eval-free rewrites applied, no chunk evaluates strings) |
| Browser E2E (Edge headless, production build + MemoryHost): start screen, new drawing, draw, Ctrl+S save, auto-save, open folder tree, quick open, clean outside reload, dirty merge + auto-save, Obsidian note, in-app rename to `.excalidraw.svg` with real Excalidraw picture exporter, export dialog, dark theme, command palette, zero console errors | `node apps/desktop/e2e/smoke.mjs` | ✅ 23/23 (`apps/desktop/e2e/last-run.log`, screenshots `e2e/screenshots/01…09`) |
| Rust release build | `pnpm --filter @flowdraw/desktop exec tauri build --bundles nsis` | ✅ `apps/desktop/src-tauri/target/release/flowdraw.exe` (6.3 MB) |
| Desktop smoke against the release exe over WebView2 CDP | `node apps/desktop/e2e/desktop-smoke.mjs` | ✅ 14/14 (`apps/desktop/e2e/desktop-last-run.log`, screenshots `e2e/screenshots/desktop-01…03.png`): app starts under the strict CSP on `http://tauri.localhost/`, Tauri host active, fonts loaded, workspace tree from `workspace_list`, `fs_read` open with source + elements, draw → auto-save via atomic IPC write, own-write suppression (no reload), external edit via the **real `notify` watcher** → dirty merge by element → written to disk, `.excalidraw.svg` fixture opened via `decodeImageScene`, ellipse drawn, picture redrawn by the real Excalidraw exporter and auto-saved (3 861 → 5 352 bytes), zero console/CSP errors |
| NSIS installer (file associations, icons, Start Menu) | `tauri build --bundles nsis` | ✅ `apps/desktop/src-tauri/target/release/bundle/nsis/flowdraw_1.0.0_x64-setup.exe` + `…-setup.nsis.zip` (see §3.1) |

### 3.1 Artifacts (Windows x64)

Final artifacts are collected in **`release/flowdraw-1.0.0-windows-x64/`** (rebuild with `node scripts/make-release.mjs`).

| Artifact | File | Size | SHA-256 |
| --- | --- | --- | --- |
| Desktop executable (portable — **must stay beside `WebView2Loader.dll`**) | `flowdraw.exe` | 6.27 MB | `c191d69d207e2493364a0c4b7e7db423747ffd3eb844cfc8d4020cf9ee6af03a` |
| WebView2 loader (required by the portable exe; Microsoft Edge WebView2 SDK, redistributable) | `WebView2Loader.dll` | 0.15 MB | `86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5` |
| Portable bundle (zip: exe + `WebView2Loader.dll` + notices + release notes) | `flowdraw-1.0.0-windows-x64-portable.zip` | 4.29 MB | — |
| Windows installer (NSIS, per-user; Start Menu + file associations; carries the WebView2 loader) | `flowdraw_1.0.0_x64-setup.exe` | 4.03 MB | `d3c104b4c6b9641661eab01bd50fe9e5ae2abf54d2d735c667fadb0e616b32fd` |
| Third-party notices | `THIRD_PARTY_NOTICES.txt` | — | — |
| Release notes | `RELEASE.md` | — | — |

Source locations: `apps/desktop/src-tauri/target/release/flowdraw.exe`, `…/target/release/WebView2Loader.dll` and `apps/desktop/src-tauri/target/release/bundle/nsis/flowdraw_1.0.0_x64-setup.exe`. `scripts/make-release.mjs` refreshes the release folder (and zip) from those.

**WebView2 loader note (fixed after first hand-over).** The GNU-toolchain build links the WebView2 loader dynamically, so `flowdraw.exe` needs `WebView2Loader.dll` in its own folder (cargo places it in `target/release`; the NSIS installer includes it — see `File "/oname=WebView2Loader.dll"` in the generated `installer.nsi`). The first portable copy contained only the exe and failed with *“WebView2Loader.dll was not found”*. The release folder, portable zip and `make-release.mjs` now include the DLL; the **release-folder** `flowdraw.exe` was re-run through the desktop smoke (`FLOWDRAW_EXE=release/…/flowdraw.exe`) with **14/14** checks passing. An MSVC rebuild links the loader statically and removes this requirement.

Screenshots from the runs are in `apps/desktop/e2e/screenshots/`.

## 4. Deviations and known limitations (vs. spec v1.0)

Accepted for 1.0; none affects the core file-format or data-safety guarantees.

1. **Native menu bar (macOS)** — not implemented; all platforms use the native window frame, the in-window app menu (▸ `flow.`), shortcuts and the command palette. The shortcut table is shared.
2. **External OS rename pairing** — the watcher emits `removed(old)` + `created(new)`; a clean tab shows the deleted banner instead of following the rename; dirty tabs keep their buffer. **In-app Rename** (F2 / tree/tab context menu) is the supported rename & conversion path and follows the spec matrix.
3. **Tauri drag-and-drop** — native OS drops open files/folders (via `onDragDropEvent`). Dropping an *image* onto the canvas to embed it is handled in the browser build only; in the desktop app OS drops are consumed natively.
4. **Accessibility** — tree rows and tabs are focusable buttons with ARIA roles/states and Enter/Space activation; full roving-arrow tree navigation, tab drag-reorder and focus-trap inside modals are not implemented. Escape/Enter handling, labels, live regions for save status/toasts are in place.
5. **Clipboard** — Excalidraw's own shape copy/paste is used as-is; the plugin's clipboard fallback and "Copy as PNG/SVG" are not ported (desktop WebView2 clipboard works for text). Element links, URL links (`http/https/mailto` only) and export were verified.
6. **Chrome i18n** — app chrome ships English only; canvas language selector covers Excalidraw's bundled locales. Strings are not yet extracted to a catalog.
7. **Property-based tests** — replaced by explicit truth-table and ported fixtures; `fast-check` was not added.
8. **Platform artifacts** — this delivery contains Windows x64 artifacts only (NSIS installer + exe + portable files). macOS/Linux must be built on their hosts (`tauri build`); the Rust and JS code use only cross-platform APIs (`trash`, `notify`, Tauri opener/dialog/window-state/single-instance).
9. **Signing / auto-update** — unsigned; updater intentionally out of scope for v1.
10. **`Show all files` / crash-recovery drafts / multi-window / split view / PDF export / CLI automation server** — out of scope per [01](01-product-spec.md) §3.2 and [06](06-quality.md) §6.
11. **Status bar zoom** — zoom percentage is shown by Excalidraw's own zoom controls; the flowdraw status bar shows format, path, save status and auto-save state instead.
12. **Spec test matrix wording** — the spec's browser-side Playwright suite lives in `e2e/smoke.mjs` (23 checks, Edge headless) rather than separate Chromium/WebKit projects; the desktop smoke covers WebView2 (Chromium-based). WKWebView/WebKitGTK paths remain to be exercised on macOS/Linux runners.
13. **`source` constant** — `https://flowdraw.app` is used as specified (D9); confirm ownership before public release.
14. **Auto-save default** — ON, 1 000 ms, all formats including PNG (D5) as specified; verified by unit and E2E tests.

## 5. Handover notes

- **Build once from a clean checkout:** `pnpm install` → `pnpm test` → `pnpm --filter @flowdraw/desktop build` (runs font copy, resizer patch, Vite build) → `pnpm --filter @flowdraw/desktop exec tauri build --bundles nsis` (needs Rust + system linker; see §2).
- **The dev scripts are self-preparing:** `dev` and `build` run `scripts/prepare-fonts.mjs` (copies Excalidraw fonts minus Xiaolai/Liberation) and `scripts/prepare-deps.mjs` (pica / image-blob-reduce worker probe → blob URL). Both fail loudly if Excalidraw's dist changes shape, as does `build/excalidraw-patches.ts`.
- **Excalidraw upgrade policy:** pinned `0.18.1` exactly (plus `nanoid` 3.3.20 override). Upgrading requires re-validating every regex in `build/excalidraw-patches.ts` and re-running the browser + desktop smokes.
- **Where behaviour lives:** formats → `packages/core/src/*`; document lifecycle → `apps/desktop/src/doc/session.ts` + `picture-sync.ts`; host → `apps/desktop/src-tauri/src/lib.rs`; UI → `apps/desktop/src/ui/*` + `src/editor/ExcalidrawEditor.tsx`.
