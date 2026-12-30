# 01 — Product Specification

## 1. Vision

**flowdraw is a standalone desktop home for Excalidraw files.** It does what Orca's official Excalidraw editor plugin does — open, draw, and save `.excalidraw`, Obsidian `.excalidraw.md`, `.excalidraw.svg` and `.excalidraw.png` files with Excalidraw 0.18 — without requiring Orca, an account, or a network connection. Because every drawing is a plain file, a person, Excalidraw.com, Obsidian, Orca, or a coding agent can all work on the same file; flowdraw merges concurrent edits by element and never loses work.

The product is deliberately narrow: **one excellent Excalidraw canvas attached to a small, fast file workspace.** It is not a general Markdown editor, knowledge base, or collaboration service.

## 2. Background: what is being reproduced

The reference is the Orca plugin `stablyai.orca-excalidraw` **v2.7.0** (MIT). Its editor is a React + `@excalidraw/excalidraw` 0.18.1 app that runs in an Orca isolated frame and treats Orca as the host for buffer, dirty state, saving and outside changes. Its functionality splits into five areas:

1. **Canvas** — full Excalidraw 0.18.1 editing (shapes, lines, arrows with bindings, text, frames, free draw, images, Mermaid-to-Excalidraw, element links, export).
2. **Document formats** — reads/writes `.excalidraw`/`.excalidraw.json`, Obsidian `.excalidraw.md`, and `.excalidraw.svg`/`.excalidraw.png` images that carry an embedded scene, including round-tripping Obsidian notes and re-drawing image formats as Excalidraw exports them.
3. **Document behaviour** — buffered edits, explicit save, optional auto-save, merge of outside changes by element with a three-way merge, conflict banner fallback, per-tab scroll/zoom kept out of the file, read-only error state.
4. **Appearance & preferences** — light/dark/system canvas theme shared across drawings, persisted shape library shared across drawings and tabs, UI language following the host locale.
5. **Exports** — PNG/SVG export via native save dialog, plus element/URL link handling.

In Orca, items 2–5 are only possible because Orca provides `orca.document.session()`, `orca.files.saveAs()`, a file watcher on the buffer, and an isolated frame. **flowdraw has to supply all of that itself.** That is the bulk of the new engineering work; the editor itself is largely a port.

## 3. Goals and non-goals

### 3.1 Goals (v1)

| ID | Goal |
| --- | --- |
| G1 | Open, edit and save all four Excalidraw file formats with byte-level conventions compatible with Excalidraw 0.18.1 and Obsidian's Excalidraw plugin; files written by flowdraw MUST reopen in those tools and vice versa. |
| G2 | Never lose or corrupt work: atomic writes, guarded saves, auto-save on by default, element-level merge of outside edits, explicit conflict resolution, deletion handling. |
| G3 | Provide a real standalone workspace: folder tree, tabs, start screen, recent files, command palette, quick open, session restore, OS file associations and single-instance open. |
| G4 | Local-first and private: zero network requests during normal operation, no account, no telemetry, assets and fonts bundled. |
| G5 | An Excalidraw-faithful canvas experience: theme (light/dark/system), shape library, all tools, element and URL links, local fonts, i18n of the canvas. |
| G6 | Image-format files behave as living documents: `.excalidraw.svg` and `.excalidraw.png` show their picture, redraw it after edits, keep their export look, and convert when renamed between formats. |
| G7 | Ship on Windows, macOS and Linux as a small Tauri 2 desktop app with a reproducible build and complete third-party licence notices. |

### 3.2 Non-goals (v1)

- Real-time multi-user collaboration, Excalidraw+ rooms, or any cloud sync service. (The local file is the sync point.)
- Excalidraw AI features (`aiEnabled` is `false`, as in the plugin), text-to-diagram services, or any MCP/agent server embedded in the app (see roadmap in [06](06-quality.md)).
- Rendering Obsidian embeds (`![[Drawing.excalidraw]]`), resolving Obsidian image attachments, or writing Obsidian-specific embeds. flowdraw preserves those references untouched and does not resolve them — same as the plugin.
- Editing Markdown prose other than the Excalidraw note structure ([03](03-file-formats.md) §4).
- A general-purpose code/text editor for arbitrary files; non-drawing files are not shown in the workspace tree.
- Plugin/extension system, multiple windows, auto-update, crash-recovery drafts, PDF export.
- Mobile or web-hosted builds.

## 4. Users and scenarios

| Persona | Need | Key flow |
| --- | --- | --- |
| **Diagram author** (Priya) | Quick local scratchpad for architecture diagrams; wants autosave and a clean dark theme. | Launch → New Drawing → draw → autosaved as `~/Drawings/Untitled.excalidraw`; export PNG by `Ctrl+Shift+E`. |
| **Obsidian note-taker** (Omar) | Maintains drawings inside an Obsidian vault as `.excalidraw.md`, opening them in flowdraw occasionally. | Open folder = vault → tree shows notes → edit → save preserves frontmatter, links, Text Elements. |
| **Developer with a coding agent** (Lena) | Agent writes/rewrites `.excalidraw` files on disk while she views/edits the same file. | File open and dirty → agent writes → flowdraw merges by element → she saves; no side loses changes. |
| **Orca user without Orca** (Sam) | Wants the plugin's exact file-format behaviour (embedded SVG/PNG scenes, Obsidian notes, rename-to-convert) in a standalone app. | Opens an `.excalidraw.svg`, edits, saves; picture is redrawn; renames to `.excalidraw.png`. |

## 5. Scope: parity matrix (plugin 2.7.0 → flowdraw)

Legend: **Parity** = same behaviour, **Adapted** = same semantics on standalone infrastructure, **New** = not in the plugin.

| # | Plugin capability (source) | flowdraw | Where |
| --- | --- | --- | --- |
| 1 | Excalidraw 0.18.1 canvas, tools, images, Mermaid, frames, bindings (`editor.jsx`, `frame-globals.js`) | Parity | [02](02-architecture.md) §7, [05](05-ux-spec.md) |
| 2 | Opens `.excalidraw`, `.excalidraw.json`; empty file = blank scene; `source` preserved (`excalidraw-scene.js`) | Parity | [03](03-file-formats.md) §3 |
| 3 | Opens/saves Obsidian `.excalidraw.md`, compressed or plain JSON block, keeps frontmatter/links, regenerates Text Elements (`obsidian-markdown.js`) | Parity | [03](03-file-formats.md) §4 |
| 4 | Opens/saves `.excalidraw.svg` and `.excalidraw.png` with Excalidraw-format embedded scene and look (`excalidraw-image.js`) | Parity (look keyword `flowdraw-look`, legacy `orca-excalidraw-look` read) | [03](03-file-formats.md) §5–6 |
| 5 | Redraws image picture after edits; picture-sync timing with flush budget (`picture-sync.js`, `picture-render.js`) | Adapted to flowdraw save pipeline | [04](04-document-model.md) §9 |
| 6 | Rename between Excalidraw formats converts on next save (`scene-sync.js` `renamedScene`) | Parity + in-app Rename command for all supported formats | [03](03-file-formats.md) §7 |
| 7 | Buffer, dirty state, Ctrl+S, auto-save after delay | Adapted: flowdraw owns buffer, dirty, save & auto-save (default on) | [04](04-document-model.md) §2–6 |
| 8 | Outside change merges by element; conflict banner when unmergeable (`scene-sync.js` `mergeScenes`) | Adapted via OS file watcher; identical merge function | [04](04-document-model.md) §6–8 |
| 9 | Per-tab scroll/zoom kept, never in file (`view-state.js`) | Parity (in memory for app run) | [04](04-document-model.md) §10 |
| 10 | Theme light/dark/system shared across drawings; Shift+Alt+D; picture dark mode independent (`theme-preference.js`, `PictureOptions`) | Parity; also theming app chrome | [05](05-ux-spec.md) §7 |
| 11 | Shape library persisted and shared across drawings/tabs (`library-storage.js`) | Adapted to `library.json` in app data, multi-window sync | [05](05-ux-spec.md) §8 |
| 12 | Export PNG/SVG via host save dialog; "Save to…"; save-dialog activation fallback (`orca-file-access.js`) | Adapted: own Export Image dialog + native save dialog | [05](05-ux-spec.md) §6, §10 |
| 13 | Canvas language follows host locale (`editor.jsx` `pickLanguage`) | Parity: app/OS locale → canvas language, plus explicit setting | [05](05-ux-spec.md) §9 |
| 14 | Element links scroll to element; `http(s)`/`mailto` links open externally | Parity (system browser) | [05](05-ux-spec.md) §11 |
| 15 | Clipboard write fallback for frame policy (`clipboard-fallback.js`) | Port only if Tauri webview refuses clipboard writes (tested per platform) | [02](02-architecture.md) §7 |
| 16 | 8-character alphanumeric IDs for new elements in notes (`excalidraw-patches.mjs` Obsidian IDs) | Parity | [03](03-file-formats.md) §4.6 |
| 17 | Eval-free font subsetter glue, no font CDN fallback, blob-URL worker probes, skipped fonts, hidden library browser button (`excalidraw-patches.mjs`, `page.css`) | Parity (same build-time patches) | [02](02-architecture.md) §7 |
| 18 | Read-only error screen for undecodable files | Parity + Reveal in folder action | [05](05-ux-spec.md) §12 |
| 19 | New Excalidraw drawing from template (`templates/empty.excalidraw`) | Parity + workspace new-file commands | [05](05-ux-spec.md) §4 |
| 20 | Workspace: folder tree, tabs, start screen, recents, palette, quick open, session restore, rename/delete/reveal, drag-drop, CLI, file associations | **New** | [05](05-ux-spec.md) |
| 21 | Settings (theme, language, autosave, delay, restore session, export defaults), About/licences | **New** | [05](05-ux-spec.md) §14 |

## 6. Key user journeys

### J1 — First launch to saved drawing
1. Launch with no session → start screen (New drawing, Open file, Open folder, recent list).
2. **New drawing** (`Ctrl+N`) → tab "Untitled", Excalidraw welcome screen on a white canvas.
3. Draw. Auto-save cannot write an untitled document, so the tab stays marked "Unsaved drawing".
4. First `Ctrl+S` opens the native save dialog (suggested `Untitled.excalidraw`, default folder: last used or Pictures) → file is written atomically → tab title becomes `Untitled.excalidraw`, status "Saved".
5. Subsequent edits auto-save 1 000 ms after the last change; tab briefly shows "Saving…".

### J2 — Workspace and session restore
1. Start screen → **Open folder** → pick `~/vault`; sidebar tree lists folders containing drawings and the supported files.
2. Click notes/files to open tabs; `Ctrl+Tab` cycles; middle-click or `Ctrl+W` closes (dirty → prompt).
3. Quit; relaunch → folder, open tabs and the active tab are restored (unless *Restore last session* is off). Scroll/zoom reset to fit content.

### J3 — Obsidian note round trip
1. Open `Sprint 14.excalidraw.md` from the tree → canvas loads the compressed scene; text elements show.
2. Add a rectangle with a label; `Ctrl+S`.
3. On disk: frontmatter, wikilinks, embedded-file references, "Element Links"/"Embedded Files" sections and prose after the drawing are preserved; the compressed block and `## Text Elements` update; the new text has an 8-character ID `^aB3xY9qZ`.

### J4 — Agent edits the open file
1. `architecture.excalidraw` is open with unsaved edits (a node moved, nothing saved yet).
2. A coding agent rewrites the file, adding two boxes and changing the background.
3. ~150 ms after the write the watcher reports it. flowdraw sees the document is dirty, merges `base`/`outside`/`mine` per element: agent's new boxes and background, plus the user's moved node (if both touched the same element, the user's version wins).
4. Canvas updates in place without moving the viewport; undo history clears; tab stays dirty.
5. The user presses `Ctrl+S`; disk now contains both sides' work.

### J5 — Rename to convert
1. `flow.excalidraw` is open. The user invokes **Rename** (`F2`) in the tab/tree and renames it to `flow.excalidraw.svg`.
2. The tab switches to SVG-image mode: the scene is kept, no picture exists yet, so picture-sync draws an SVG (after 300 ms idle or during save) and the tab becomes dirty.
3. `Ctrl+S` writes `<svg>…<metadata>payload</metadata>…</svg>`. Opening the file in a browser shows the drawing; opening it in Excalidraw.com or flowdraw restores the scene.

### J6 — Export a PNG copy
1. In a drawing, canvas menu ☰ → **Export image…** or `Ctrl+Shift+E`.
2. Dialog: PNG, 2×, background on, dark off → the canvas is exported through `exportToBlob` and saved with the native save dialog as `<name>.png`; the drawing itself is untouched.

## 7. Success criteria

| ID | Criterion | Measure |
| --- | --- | --- |
| S1 | Format fidelity | Every case in [03](03-file-formats.md) §9 and [06](06-quality.md) §4 passes; golden fixtures produced by Excalidraw 0.18.1 open and re-save without loss; files written by flowdraw open in Excalidraw 0.18.1, Obsidian Excalidraw plugin, and Orca plugin 2.7.0. |
| S2 | No data loss | Automated tests prove: clean outside change reloads; dirty outside change merges with zero lost edits for all merge truth-table rows; failed/blocked save never clears dirty state; atomic write leaves the original intact if interrupted. |
| S3 | Picture freshness | After idle or a normal save, an `.excalidraw.svg`/`.excalidraw.png` file's embedded scene and picture agree; a slow picture never blocks a save past its budget and is sent afterwards. |
| S4 | Workspace usability | A new user can open a folder, open two drawings, switch tabs without losing scroll/zoom, close and relaunch to the same tabs without documentation. |
| S5 | Offline & private | A normal session (open, edit, save, export, theme change, library use) produces zero network requests (verified by CSP + e2e network log). |
| S6 | Startup & responsiveness | Cold start to interactive shell ≤ 2 s, first canvas ≤ 3.5 s on reference hardware; edits never block on disk I/O ([06](06-quality.md) §2). |

## 8. Assumptions & dependencies

- `@excalidraw/excalidraw` **0.18.1** stays the canvas engine; React **18.3.1**, `lz-string` **1.5.0**, `pako` **2.0.3** are pinned as in the plugin's `build/package.json`. Excalidraw 0.18 is treated as a stabilized dependency; upgrading is its own project (§ risk in [06](06-quality.md)).
- The plugin's source (`stablyai/orca-plugins/plugins/excalidraw`, MIT) may be ported with attribution; flowdraw carries the MIT licence text and credits.
- Obsidian's Excalidraw plugin note layout is a de-facto format, not a formal spec; compatibility is defined by the plugin's regex rules and round-trip tests ([03](03-file-formats.md) §4) plus manual checks in Obsidian.
- Tauri 2 with system webviews (WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux). Behaviour differences are covered in [06](06-quality.md) §4.

## 9. Glossary

| Term | Meaning |
| --- | --- |
| **Scene** | The decoded drawing document: `elements`, `appState` (subset saved to file), `files` (embedded binary images), optional `source`, plus format-specific fields (`markdown`, `compressed`, `image`, `stale`, `look`). |
| **Buffer** | The last encoded representation of the scene (JSON text, Markdown text, SVG text, or PNG bytes), i.e. what a save would write. |
| **Dirty** | Buffer differs from what is on disk (or untitled document with edits). |
| **Base** | The scene corresponding to the last known disk content; third leg of the three-way merge. |
| **Outside change** | A modification to the file on disk that flowdraw did not make (watcher event). |
| **Look** | Export settings of an image-format document: `{ scale: 1|2|3, background: boolean, dark: boolean }`. |
| **Stale** | An image-format scene whose picture no longer reflects the scene; picture-sync will redraw it. |
| **Picture** | The rendered image part of `.excalidraw.svg` (SVG text) or `.excalidraw.png` (PNG bytes) without the scene. |
| **Saved app state** | The canvas settings written to files: `viewBackgroundColor`, `gridModeEnabled`, `gridSize`, `gridStep`. Selection, scroll and zoom never reach a file. |
| **Note drawing block** | The `## Drawing` + ```` ```compressed-json ```` / ```` ```json ```` block in `.excalidraw.md`. |
| **Embedded scene** | The Excalidraw payload inside an SVG `<metadata>` or PNG `tEXt` chunk. |
