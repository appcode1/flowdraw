# flowdraw — Product & Engineering Specifications

**Status:** Draft v1.0 · 2026-12-30
**Scope:** Standalone desktop app with the functionality of the Orca **Excalidraw** plugin (`stablyai.orca-excalidraw` 2.7.0, MIT), plus a file workspace.
**Normative keywords:** MUST, MUST NOT, SHOULD, SHOULD NOT, MAY (RFC 2119).

---

## 1. What flowdraw is

flowdraw is a local-first desktop app for drawing and editing [Excalidraw](https://excalidraw.com) diagrams that live as **plain files on disk**:

| File | What it is |
| --- | --- |
| `*.excalidraw`, `*.excalidraw.json` | Excalidraw scene JSON |
| `*.excalidraw.md` | Obsidian Excalidraw note (scene embedded in Markdown) |
| `*.excalidraw.svg` | SVG image carrying its Excalidraw scene |
| `*.excalidraw.png` | PNG image carrying its Excalidraw scene |

It gives the same editing experience as Orca's Excalidraw editor — Excalidraw 0.18 canvas, all four formats with round-trip fidelity, save/auto-save, three-way merge of outside edits by element, per-tab view state, themes, shape library, image export, language — and adds what a standalone app needs: a workspace file tree, tabs, recent files, command palette, OS file associations, and native open/save dialogs. Everything runs offline on the user's machine; there is no account, server, or telemetry.

The defining constraint inherited from the plugin: **the file on disk is the source of truth and the integration point.** Any tool — Excalidraw.com, Obsidian, Orca, a text editor, a coding agent — can read or rewrite the file, and flowdraw opens it, merges with it, and writes it back in the same format.

## 2. Decisions already made (confirmed with the requester)

| # | Decision | Value |
| --- | --- | --- |
| D1 | Platform | Desktop app (Windows, macOS, Linux) |
| D2 | Scope | Full parity with the Orca Excalidraw plugin 2.7.0 **plus** workspace (tabs, file tree, recent files, command palette, templates) |
| D3 | Stack | Tauri 2 (Rust shell) · React + TypeScript + Vite · `@excalidraw/excalidraw` 0.18 · Zustand |
| D4 | Parity baseline | Orca plugin `stablyai.orca-excalidraw` v2.7.0 (`stablyai/orca-plugins/plugins/excalidraw`, MIT). Behaviour is ported from its source, not re-invented. |

## 3. Decisions made in these specs (change them before implementation if you disagree)

| # | Decision | Where |
| --- | --- | --- |
| D5 | **Auto Save is ON by default** (1 000 ms after last edit) for every format, including `.excalidraw.png`. Orca's plugin leaves auto-save to Orca's global setting and does not auto-save PNG bytes; flowdraw owns its own writes so it can do both. | [04](docs/04-document-model.md) |
| D6 | Settings, shape library, recent files and session live in the **app-data directory** as small JSON files (not `localStorage`), synchronized across windows with `BroadcastChannel`. | [02](docs/02-architecture.md) |
| D7 | flowdraw implements its **own Export Image dialog** (PNG/SVG, scale, background, dark, embed scene) and its own Save As, instead of Excalidraw's download-based menu items. | [02](docs/02-architecture.md), [05](docs/05-ux-spec.md) |
| D8 | PNG look metadata is written as tEXt keyword `flowdraw-look`; the reader also accepts Orca's `orca-excalidraw-look` for files it saved. | [03](docs/03-file-formats.md) |
| D9 | New drawings carry `"source": "https://flowdraw.app"` (product constant); existing files keep their original `source` forever. | [03](docs/03-file-formats.md) |
| D10 | Document semantics (decode, encode, merge, picture sync, flush budgets) run in the **renderer**, in a pure-TS package with no Tauri or React imports; Rust only stores bytes, watches files and shows dialogs. | [02](docs/02-architecture.md) |
| D11 | v1 ships English UI with all app strings externalized; canvas language is selectable and defaults to the app/OS locale. | [05](docs/05-ux-spec.md) |
| D12 | No auto-update, no crash-recovery drafts, no multi-window, no built-in agent server in v1 (see roadmap). | [06](docs/06-quality.md) |

## 4. Document index

| Document | Read it for |
| --- | --- |
| [01 — Product spec](docs/01-product-spec.md) | Vision, goals/non-goals, personas, parity matrix, user journeys, success metrics, glossary |
| [02 — Architecture](docs/02-architecture.md) | Stack, process model, repo layout, module map, host IPC contract, Excalidraw integration & patches, build & packaging, ADRs |
| [03 — File formats](docs/03-file-formats.md) | Normative rules for `.excalidraw`, `.excalidraw.md`, `.excalidraw.svg`, `.excalidraw.png`, embedded scenes, look metadata, rename-to-convert, fixtures |
| [04 — Document model](docs/04-document-model.md) | Buffer/dirty/save/auto-save, guarded atomic writes, file watching, outside-change handling, three-way merge algorithm, conflict banner, picture sync & timing budgets, view state |
| [05 — UX spec](docs/05-ux-spec.md) | Window layout, sidebar/tree, tabs, start screen, command palette, shortcuts, main menu inside canvas, Export dialog, themes, library, language, links, settings, OS integration, accessibility |
| [06 — Quality, testing & delivery](docs/06-quality.md) | Non-functional requirements, performance budgets, security & privacy, test strategy & matrix, milestones, risks, open questions |

## 5. One-paragraph mental model

Rust (Tauri core) owns the window, the single-instance lock, native dialogs, the app-data files, the open workspace folder, and one filesystem watcher. The React renderer owns everything the user sees: the workspace shell (sidebar, tabs, palette, settings) and, inside each tab, an Excalidraw 0.18 canvas wrapped by flowdraw's editor layer. The document pipeline is a port of the plugin's `openSceneSession` / `syncPicture` design: canvas edits are encoded (debounced 250 ms) into an in-memory buffer that marks the document dirty; saves (Ctrl+S, or auto-save 1 000 ms after the last change) flush the picture if the file is an image, encode the scene, and ask Rust to atomically write it. When the watcher reports a change the app did not make, flowdraw decodes the new disk content, and if the document also has unsaved edits it three-way merges by element ID (`base`, `outside`, `mine`) exactly as the plugin does; only when merging is impossible (undecodable content, or a PNG changed on disk while dirty) does a conflict banner ask the user to keep one side.

## 6. Parity source & credits

Behavioural reference (read in full while writing these specs): **<https://github.com/stablyai/orca-plugins/tree/main/plugins/excalidraw>** — v2.7.0, MIT.

| Plugin source | Ported / specified in |
| --- | --- |
| `README.md`, `build/README.md`, `orca-plugin.json`, `templates/empty.excalidraw` | Scope & parity matrix [01](docs/01-product-spec.md) §5, format registry [03](docs/03-file-formats.md) §1 |
| `build/src/excalidraw-scene.js`, `obsidian-markdown.js`, `excalidraw-image.js`, `scene-sync.js` | Codecs [03](docs/03-file-formats.md) §2–7; module names in [02](docs/02-architecture.md) §3 |
| `build/src/picture-sync.js`, `picture-render.js`, `view-state.js` | Image redraw & budgets [04](docs/04-document-model.md) §9–10 |
| `build/src/editor.jsx`, `theme-preference.js`, `library-storage.js`, `clipboard-fallback.js`, `page.css` | Editor integration [02](docs/02-architecture.md) §7, UX [05](docs/05-ux-spec.md) §7–13 |
| `build/excalidraw-patches.mjs`, `build/build.mjs`, `build/package.json` | Build patches, pinned versions, notices [02](docs/02-architecture.md) §2, §7.2, §11 |
| `build/test/*.test.mjs`, `build/test/fixtures/*` (real Excalidraw 0.18.1 exports) | Test plan & acceptance cases [03](docs/03-file-formats.md) §9, [06](docs/06-quality.md) §2 |

flowdraw is an independent app and is not affiliated with Orca, Stably, Obsidian, or Excalidraw. All third-party licences (Excalidraw, fonts, lz-string, pako, Mermaid, etc.) MUST be reproduced in the app's About → Open-source licences screen and a `THIRD_PARTY_NOTICES.txt` shipped with the installer.

## 7. How to review this spec set

1. Start with [01](docs/01-product-spec.md) §3 (goals/non-goals) and §5 (parity matrix) — confirm nothing from the plugin is missing or unwanted.
2. Check decisions D5–D12 above; each lists the alternative in the linked document.
3. [03](docs/03-file-formats.md) and [04](docs/04-document-model.md) are normative and directly testable; [06](docs/06-quality.md) §7 lists the open questions still needing a product call (OQ-3, OQ-4, OQ-6 change behaviour noticeably).

## 8. Implementation v1.0.0 (delivered)

The app is implemented in this repository. Team assignments, verification evidence, deviations and handover notes are in [docs/07-delivery-plan.md](docs/07-delivery-plan.md).

```
flowdraw/
├─ packages/core/                # pure-TS codecs + merge (ported from the Orca plugin, MIT) + tests
├─ apps/desktop/                 # Vite + React 18.3.1 + @excalidraw/excalidraw 0.18.1 renderer
│  ├─ src/host/                  # HostBridge: TauriHost (IPC) + MemoryHost (browser demo/tests)
│  ├─ src/doc/                   # DocSession, PictureSync, drawPicture/lookOf, serialize, convert, exporter
│  ├─ src/editor/                # Excalidraw canvas wrapper, globals, main menu, picture options
│  ├─ src/app/                   # controller (sessions, workspace, commands), zustand store, notices
│  ├─ src/ui/                    # tabs, sidebar tree, start screen, banners, palette, dialogs, toasts
│  ├─ build/excalidraw-patches.ts# Excalidraw dist patches (font CDN, Obsidian IDs, eval-free glue)
│  ├─ scripts/                   # font copy, pica worker-probe patch, icon generator
│  ├─ test/                      # session + picture-sync tests (30)
│  ├─ e2e/                       # browser smoke (23 checks) + desktop smoke over WebView2 CDP, screenshots
│  └─ src-tauri/                 # Rust host: atomic guarded writes, watcher, dialogs, app-data, single instance
└─ docs/                         # specs 01–06 + delivery plan 07
```

### Run it

```sh
pnpm install
pnpm dev                         # browser demo (MemoryHost + demo workspace) at http://localhost:5173
# or the desktop app in development:
pnpm --filter @flowdraw/desktop exec tauri dev
```

Desktop prerequisites: Node 20+, pnpm 10, Rust (rustup), and the Tauri prerequisites for your OS (WebView2 on Windows). The reference build used Rust `x86_64-pc-windows-gnu` + a MinGW-w64 linker; an MSVC toolchain works equally and is recommended for signed distribution builds.

### Verify

```sh
pnpm typecheck                   # core + desktop
pnpm test                        # core 39 tests + desktop 30 tests
pnpm --filter @flowdraw/desktop build          # production web build + Excalidraw patch checks
node apps/desktop/e2e/smoke.mjs                # browser E2E (needs the build + installed Edge/Chrome)
node apps/desktop/e2e/desktop-smoke.mjs        # real-exe E2E (needs src-tauri/target/release/flowdraw.exe)
```

### Package the desktop app (Windows)

```sh
pnpm --filter @flowdraw/desktop exec tauri build --bundles nsis
```

Final artifacts are in **`release/flowdraw-1.0.0-windows-x64/`** (`flowdraw_1.0.0_x64-setup.exe`, `flowdraw.exe` + `WebView2Loader.dll`, `flowdraw-1.0.0-windows-x64-portable.zip`, `THIRD_PARTY_NOTICES.txt`, `RELEASE.md`); rebuild that folder with `node scripts/make-release.mjs`. **Portable users: keep `WebView2Loader.dll` beside `flowdraw.exe`, or just run the installer.** Checksums and verification evidence are in [docs/07-delivery-plan.md](docs/07-delivery-plan.md) §3.

### Windows-x64 Portable version 1.0.0
Download and unzip it: https://github.com/appcode1/flowdraw/releases/download/1.0-windows-x64-portable/flowdraw-1.0.0-windows-portable.zip

### Windows-x64 Setup version 1.0.0
Download and install it: https://github.com/appcode1/flowdraw/releases/download/1.0-windows-x64-setup/flowdraw_1.0.0_x64-setup.exe
