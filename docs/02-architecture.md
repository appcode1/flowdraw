# 02 — Architecture

## 1. Principles

1. **Port, don't reinterpret.** Format codecs and merge rules are ported from the Orca plugin source with the same names, regexes and edge cases, then locked by the plugin's own tests and fixtures (MIT, with attribution). Where flowdraw must differ, the difference is listed in §9.
2. **Pure core, thin shell.** All document semantics live in `packages/core` (TypeScript, no React, no Tauri, no DOM except where Excalidraw's export APIs are needed). Rust only stores bytes, watches directories and shows native dialogs. The core is testable in plain Node.
3. **Renderer owns the document; Rust owns the disk.** The canvas, buffer, dirty state and merge run in the webview. Rust never parses drawings; it writes exactly the bytes it is given and reports what changed on disk.
4. **The file is the API.** Nothing is stored only inside the app. Removing flowdraw leaves usable Excalidraw files. This is what makes external agents and other editors first-class collaborators.
5. **Fail safe, not silent.** Every decode returns `{ error }` instead of throwing into the UI; failed saves keep dirty; unmergeable outside changes open a conflict banner instead of guessing.

## 2. Technology stack

| Layer | Choice | Version | Note |
| --- | --- | --- | --- |
| Shell | Tauri | 2.x | Windows 10/11 x64+arm64, macOS 12+, Linux x64 |
| Core (Rust) | `tauri`, `notify` (via `notify-debouncer-full` or equivalent), `serde`, `serde_json`, `tempfile`, `trash`, `tauri-plugin-dialog`, `tauri-plugin-opener`, `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tauri-plugin-clipboard-manager` (optional) | current stable | No `tauri-plugin-fs`; see §5.4 |
| UI | React + React DOM | **18.3.1** | Same as plugin; matches Excalidraw 0.18.1 peer/tested version |
| Language/build | TypeScript (strict), Vite, pnpm workspaces | current stable | Vite replaces the plugin's esbuild pipeline, but Excalidraw dist patches are re-implemented as Vite/esbuild plugins (§7) |
| Canvas | `@excalidraw/excalidraw` | **0.18.1** (exact) | MIT; with its bundled `@excalidraw/mermaid-to-excalidraw` |
| Codecs | `lz-string` **1.5.0**, `pako` **2.0.3** | exact | Same as plugin (`compressToBase64`/`decompressFromBase64`, raw deflate/inflate) |
| State | Zustand | current stable | Workspace store, tabs store, settings store, per-tab document handles |
| IDs | `nanoid` 3.3.20 (Excalidraw's own dependency via overrides) | exact | Obsidian 8-char IDs injected into Excalidraw's dist, as in plugin |
| Tests | Vitest, `@testing-library/react`, Playwright (web build with mock host), WebDriver smoke via `tauri-driver` | current stable | See [06](06-quality.md) |

Pinned transitive versions follow the plugin's `build/package.json` overrides (`nanoid` 3.3.20 / 5.1.16, `katex` 0.18.10, `lodash-es` 4.18.1, `cross-spawn` 7.1.1, `dompurify` 3.5.1) unless a documented security review supersedes them.

## 3. Source-of-truth mapping (Orca plugin → flowdraw)

Repository: <https://github.com/stablyai/orca-plugins/tree/main/plugins/excalidraw>

| Plugin file (reference) | What it does | flowdraw module |
| --- | --- | --- |
| `orca-plugin.json` | Declares 4 editors + 1 new-file template; entry points per format | Format registry in `packages/core/src/paths.ts` + UI tab creation |
| `templates/empty.excalidraw` | Blank scene template | `packages/core/src/templates.ts` (`emptyDrawing(source)`) |
| `build/src/main.js`, `frame-globals.js` | Sets `EXCALIDRAW_ASSET_PATH`, `EXCALIDRAW_EXPORT_SOURCE` before Excalidraw loads | `apps/desktop/src/editor/globals.ts`, imported first in `main.tsx` |
| `build/src/excalidraw-scene.js` | Scene JSON parse/validate, `source` preservation | `packages/core/src/scene.ts` (same exports + error strings) |
| `build/src/obsidian-markdown.js` | Obsidian note read/write, Text Elements | `packages/core/src/obsidian-markdown.ts` |
| `build/src/excalidraw-image.js` | SVG/PNG payload embed/extract, look read/write, PNG chunks/CRC, blank placeholders | `packages/core/src/image.ts` |
| `build/src/scene-sync.js` | `decodeScene`, `decodeImageScene`, `encodeScene`, `editedScene`, `mergeScenes`, `SAVED_APP_STATE`, `pickSavedAppState`, `openSceneSession` | `packages/core/src/codec.ts` + `packages/core/src/merge.ts`; session loop in `apps/desktop/src/doc/session.ts` (replaces `orca.document.session`) |
| `build/src/picture-sync.js` | Stale picture scheduling, idle draw, flush budget, held picture | `apps/desktop/src/doc/picture-sync.ts` (direct port; injects timers for tests) |
| `build/src/picture-render.js` | Look detection, `drawPicture` via `exportToSvg`/`exportToBlob` | `apps/desktop/src/doc/picture-render.ts` + `look.ts` in core (detection logic is pure) |
| `build/src/theme-preference.js` | `light`/`dark`/`system` preference, effective theme | `packages/core/src/theme.ts`; persistence in settings store (§6) |
| `build/src/view-state.js` | `keptView`, `viewKeeper`, finite-number validation | `apps/desktop/src/doc/view-state.ts` (per-tab view in workspace store) |
| `build/src/library-storage.js` | Library adapter, unreadable-data rescue, storage sync | `apps/desktop/src/services/library.ts` (persistence via app data instead of `localStorage`) |
| `build/src/clipboard-fallback.js` | Keeps copied shapes when clipboard write is refused | `apps/desktop/src/editor/clipboard-fallback.ts` (included only if platform testing shows the need) |
| `build/src/editor.jsx` | React app: session wiring, menu, welcome screen, theming, language, links, picture options | `apps/desktop/src/editor/ExcalidrawEditor.tsx` + hooks |
| `build/src/page.css` | Base styles, error panel, hidden library browse button | `apps/desktop/src/editor/editor.css` |
| `build/excalidraw-patches.mjs` | Build-time Excalidraw dist patches (fonts, CDN, IDs, eval-free glue, worker probe) | `apps/desktop/build/excalidraw-patches.ts` (Vite plugin; same regexes and `check()`) |
| `build/build.mjs` | Deterministic build, font copy, notices generation, size guard | Vite config + `scripts/notices.mjs` (reproducible notices, bundle budget) |
| `build/src/orca-file-access.js` | Replaces `browser-fs-access` with host save dialog | **Not needed**: flowdraw never enables Excalidraw's file load/save paths; own Export dialog (§5.5) |
| `build/test/*.test.mjs`, `build/test/fixtures/*` | Behavioural tests and real Excalidraw 0.18.1 exports | Ported to Vitest in `packages/core/test` and `apps/desktop/test`; fixtures copied verbatim |
| `build/README.md`, `README.md` | Behavioural documentation | Captured in [03](03-file-formats.md) and [04](04-document-model.md) |

Anything in the plugin not listed here (manifest fields, Orca frame concerns, isolated-frame CSP, `orca.document`, `orca.files`, `orca.shell`, `orca.locale`) is replaced by flowdraw's own host layer (§5) and is not ported.

## 4. Process & runtime model

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Tauri Core process (Rust)                                                  │
│  • App lifecycle, single instance, window + native menu (macOS)            │
│  • fs commands: read / atomic write / rename / trash / stat                │
│  • Directory watcher (workspace root + folders of open docs) → debounce    │
│    → own-write suppression → emit `fs://changed`                           │
│  • Native dialogs (open files, pick folder, save as)                       │
│  • App-data files: settings.json, library.json, recent-files.json,         │
│    session.json, window-state.json                                         │
│  • No drawing parsing, no scene state                                      │
└──────────────▲───────────────────────────────────────────┬─────────────────┘
       invoke() │ (commands)                        events │ (fs://changed, app://open-paths,
                │                                           │  menu://command, window://close-requested)
┌──────────────┴───────────────────────────────────────────▼─────────────────┐
│ Webview (React 18 + TS)                                                    │
│  Shell: TitleBar-less layout (native frame) · Sidebar/Tree · TabStrip ·     │
│         StatusBar · CommandPalette · Settings · StartScreen · Banners       │
│  Editor per tab: Excalidraw 0.18.1 canvas                                   │
│    └ DocSession (buffer, dirty, debounce, save, autosave, merge, conflicts) │
│        ├ codec (packages/core)   ├ merge (packages/core)                    │
│        ├ PictureSync (image formats)                                        │
│        └ HostBridge → TauriHost (invoke/events) | MemoryHost (tests/dev)    │
│  Stores: workspace (Zustand), tabs, settings, library, notifications        │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Single window** in v1. Opening files from a second app instance/CLI focuses the window and opens the paths as tabs (`app://open-paths`).
- **One webview** hosts all tabs. Inactive tabs unmount their canvas (freeing memory, like Orca unloading an editor frame) but keep their `DocSession` (buffer, dirty state, base, view) alive in the renderer. Keeping the session alive is required so background outside changes still merge and auto-save still fires for non-visible tabs.
- **Watcher**: one recursive watcher per open workspace root; for folders outside the workspace, watch only the specific directories containing open documents. Events are debounced 150 ms and batched per root.

## 5. Host layer (flowdraw's replacement for `window.orca`)

### 5.1 `HostBridge` interface (renderer side)

```ts
export interface HostBridge {
  // files
  read(path: string): Promise<ReadResult>                       // text or bytes + snapshot
  write(path: string, content: FileContent, expected: Snapshot | null): Promise<WriteResult>
  rename(from: string, to: string): Promise<WriteResult>
  moveToTrash(path: string): Promise<void>
  stat(path: string): Promise<StatResult>
  // workspace & dialogs
  listDrawings(root: string, relativeDir: string): Promise<TreeEntry[]>
  pickFolder(): Promise<string | null>
  openFilesDialog(): Promise<string[]>
  saveAsDialog(opts: { suggestedName: string; defaultDir?: string }): Promise<string | null>
  reveal(path: string): Promise<void>
  // persistence (app data)
  kvLoad<T>(name: StoreName): Promise<T | null>; kvSave(name: StoreName, value: unknown): Promise<void>
  // misc
  initialPaths(): Promise<string[]>
  closeWindow(): Promise<void>
  onFsChanged(cb: (batch: FsChangeBatch) => void): Unsubscribe
  onOpenPaths(cb: (paths: string[]) => void): Unsubscribe
  onMenuCommand(cb: (id: string) => void): Unsubscribe
  onCloseRequested(cb: () => void): Unsubscribe   // Rust asks; renderer flushes/prompts, then calls closeWindow()
  platform: 'windows' | 'macos' | 'linux'
  locale: string
}
```

`MemoryHost` implements the same interface in-memory (with an injectable fake clock) for unit/component/Playwright tests; `TauriHost` wraps `invoke`/`listen`. **No feature in the app may import `@tauri-apps/api` directly except `TauriHost` and `platform.ts`.**

`FileContent = { kind: 'text'; text: string } | { kind: 'bytes'; bytes: ArrayBuffer }`, chosen by the document format's content kind: `.excalidraw`, `.excalidraw.json`, `.excalidraw.md`, `.excalidraw.svg` are text (UTF-8); `.excalidraw.png` is bytes.
`Snapshot = { mtimeMs: number; size: number; hash: string }` (hash = BLAKE3/xxhash of bytes, computed in Rust).

### 5.2 Tauri commands (Rust → renderer invocation)

| Command | Arguments | Returns | Notes |
| --- | --- | --- | --- |
| `fs_read` | `path` | `{ kind:'text', text, snapshot }` \| `{ kind:'bytes', bytes, snapshot }` | Kind chosen by caller-passed `kind` hint from the extension; Rust validates UTF-8 for text |
| `fs_write` | `path, content, expected: Snapshot\|null, createDirs: false` | `{ ok:true, snapshot }` \| `{ ok:false, reason:'changed-on-disk'\|'not-found'\|'permission-denied'\|'io', message }` | Atomic write (§5.4). With `expected`, re-stat before writing; mismatch → `changed-on-disk` and nothing written |
| `fs_rename` | `from, to` | same as write result | Fails if `to` exists (no silent overwrite); same volume rename |
| `fs_move_to_trash` | `path` | `void` | OS trash via `trash` crate |
| `fs_stat` | `path` | `{ exists, isDir, snapshot? }` | Used for restore checks, missing-file state, path conflicts |
| `workspace_list` | `root, relDir` | `TreeEntry[]` (`{ name, path, kind:'dir'\|'file', format?, hasDrawings }`) | Lazy, one directory level; filters per §5.6 |
| `dialog_pick_folder` / `dialog_open_files` / `dialog_save_as` | see HostBridge | chosen path(s) or `null` | Native dialogs via `tauri-plugin-dialog`; saveAs validates the returned extension |
| `app_initial_paths` | — | `string[]` | CLI arguments / OS "open with" paths at launch |
| `window_close_now` | — | `void` | Destroys window after renderer finished closing flow |
| `os_reveal` | `path` | `void` | Opens file manager with item selected |
| `kv_load` / `kv_save` | `name, value?` | JSON | Only allow-listed names: `settings`, `library`, `recent-files`, `session` |
| `clipboard_write_png` (optional) | PNG bytes | `void` | For "Copy as PNG" if the platform webview cannot write image clipboard |

**Path authorization (in Rust, per command):** a path is allowed if it is (a) inside an open workspace root, (b) the bound path of an open document, or (c) a path returned by a native dialog in this app session. All other paths are rejected with `permission-denied`. This replaces Tauri's static fs scope and lets users open files anywhere without pre-declaring scopes.

### 5.3 Events (Rust → renderer)

| Event | Payload | When |
| --- | --- | --- |
| `fs://changed` | `{ root: string \| null, events: FsEvent[] }`, `FsEvent = { path, kind: 'created'\|'modified'\|'removed'\|'renamed', oldPath?, snapshot? }` | Debounced 150 ms batch. Tree refresh uses the whole batch; open documents only react when `batch.events` contains their path. `snapshot` is omitted for removals and for paths over the size cap (docs then re-stat via `fs_stat`). |
| `app://open-paths` | `{ paths: string[] }` | Second instance launched with file/folder arguments (single-instance plugin forwards argv) |
| `menu://command` | `{ command: MenuCommand }` | Native macOS menu items (File/Edit/View/Window/Help). On Windows/Linux the app menu is rendered in-window by React and executes the same command IDs directly. |
| `window://close-requested` | `{}` | Window close/quit requested; Rust `prevent_close()` until renderer calls `window_close_now` |

### 5.4 Atomic, guarded writes

1. Re-read metadata. If `expected` is given and `(mtimeMs, size)` or content hash differs from `expected` → return `changed-on-disk` without writing. (Hash compare only when mtime moved but hash matches, to tolerate coarse timestamp granularity → then proceed.)
2. Write bytes to a temporary file in the **same directory**: `.~flowdraw-tmp-<random>` (hidden name; excluded from tree and ignored by watcher/self-write logic).
3. `fsync` the temp file; replace target atomically (`ReplaceFileW`/`MoveFileExW(REPLACE_EXISTING|WRITE_THROUGH)` on Windows; `rename(2)` on Unix). Preserve permissions of an existing target. Clean up temp on any failure.
4. Record `{ path, hash, size, at: Instant }` in a short-lived own-write table (valid 3 s).
5. Watcher events whose content hash matches a recorded own-write (or whose path is a temp file) are swallowed. Even if a self-event leaks through, the renderer compares the disk hash with its last-known snapshot and ignores it.

Rust keeps no dependency on Tauri's fs plugin; symlinked paths are canonicalized for authorization comparisons only, while the user-visible path is what gets written.

### 5.5 Save dialogs vs exports

- **Save As** (document): `dialog_save_as({ suggestedName: '<current name or Untitled.excalidraw>', defaultDir })` → `fs_write(path, buffer, expected:null)`; the tab re-binds to the new path and format is derived from the chosen extension (conversion rules in [03](03-file-formats.md) §7 apply when the extension changes format — the Save As dialog filters to the current format by default, with "All supported Excalidraw files" to convert).
- **Export image…**: flowdraw's own dialog (§ [05](05-ux-spec.md) §6) builds a PNG/SVG blob using Excalidraw's `exportToBlob`/`exportToSvg` with the chosen options, then `dialog_save_as({ suggestedName: '<name>.png', defaultDir: dirname(doc) })` and writes with `fs_write(..., expected:null)`. `dialog_save_as` is called from the dialog's Export button click; since the export is fast, keep the default-dir fallback so no transient-activation problem arises (unlike Orca's frame, Tauri commands may open dialogs at any time; the plugin's `confirmSave` re-click step is not needed).
- The Excalidraw menu items that use browser downloads or `browser-fs-access` are **disabled** (`loadScene:false`, `saveToActiveFile:false`, `export`/`saveAsImage` action flags off) and replaced by our menu items (§7.3). Therefore `orca-file-access.js` is not ported.

### 5.6 Workspace tree rules

- Recognized drawing extension (case-insensitive, longest suffix wins): `.excalidraw.md`, `.excalidraw.svg`, `.excalidraw.png`, `.excalidraw.json`, `.excalidraw`.
- A directory is listed if it contains at least one recognized drawing anywhere beneath it (`hasDrawings`), computed lazily by Rust while skipping hidden/system directories (`.git`, `node_modules`, `.obsidian`, `$RECYCLE.BIN`, `System Volume Information`, dot-directories on Unix, `.*` on Windows) and excluding temp files (`.~flowdraw-tmp-*`). Symlinked directories are not followed.
- Sorting: directories first, then files, case-insensitive natural order.

## 6. Persistence (app-data directory)

Path from Tauri's `app_data_dir()` with identifier `app.flowdraw.desktop` (Windows `%APPDATA%\app.flowdraw.desktop\`, macOS `~/Library/Application Support/app.flowdraw.desktop/`, Linux `~/.config/app.flowdraw.desktop/`). All files are written atomically. Corrupt JSON → rename to `<name>.corrupt-<timestamp>` and use defaults (library rescue mirrors the plugin's "moved aside" behaviour).

| File | Shape (version 1) |
| --- | --- |
| `settings.json` | `{ version:1, theme:'system'\|'light'\|'dark', appLanguage:'system'\|locale, canvasLanguage:'system'\|ExcalidrawLangCode, autoSave:boolean, autoSaveDelayMs:number (300–10000, default 1000), restoreSession:boolean, sidebarOpen:boolean, sidebarWidth:number, lastExport:{format:'png'\|'svg', scale:1\|2\|3, background:boolean, dark:boolean, embedScene:boolean}, lastLook:{scale,background,dark} }` |
| `library.json` | Excalidraw library payload as saved by `useHandleLibrary`'s adapter (`{ type:'excalidrawlib', version, libraryItems:[...] }`); absent = Excalidraw defaults |
| `recent-files.json` | `{ version:1, items:[{ path, name, format, openedAt }] }` max 20, de-duplicated by path, missing files pruned on read |
| `session.json` | `{ version:1, workspaceRoot:string\|null, tabs:[{ path\|null(untitled), untitledId?, format }], activeTab:number, sidebarOpen?:boolean }` written on change (debounced 500 ms) and on close |
| `window-state.json` | managed by `tauri-plugin-window-state` |

Cross-window/cross-tab consistency: v1 has one window, so `BroadcastChannel('flowdraw')` messages are used only between the app and dev/test frames; the settings store writes through `kv_save` and updates subscribers synchronously. (The plugin's `storage` event synchronization for theme and library is replaced by the store.)

## 7. Excalidraw integration

### 7.1 Loading and globals

`apps/desktop/src/editor/globals.ts` is imported before any `@excalidraw/excalidraw` module evaluates:

```ts
window.EXCALIDRAW_EXPORT_SOURCE = 'https://flowdraw.app'      // D9
window.EXCALIDRAW_ASSET_PATH = new URL('./fonts/', import.meta.url).href   // bundled Excalidraw fonts
```

CSP (in `tauri.conf.json`): `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; connect-src 'self' ipc: http://ipc.localhost; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'`. (Tauri needs its IPC origins in `connect-src`; no remote host is allowed.)

### 7.2 Build-time Excalidraw patches (ported from `excalidraw-patches.mjs`)

Implemented as a Vite plugin in `apps/desktop/build/excalidraw-patches.ts`. Every patch is mandatory: the build MUST fail when a pattern no longer matches (`check()`), and a post-build scan MUST verify no output evaluates strings (`evaluatesStrings`). Rewrites must keep the exact regex semantics of the plugin.

| Patch | Reason | Rule |
| --- | --- | --- |
| Skip fonts `Xiaolai`, `Liberation` | 12 MB CJK shards / GPL font | Replace `"./fonts/<family>/<file>.woff2"` with `"local:<family>"` in dist; don't copy those font dirs |
| Remove font CDN fallback | Offline/CSP | Strip `X.push(new URL(x, x.ASSETS_FALLBACK_URL)),X` pattern so only local fonts are tried |
| Eval-free font-subsetter glue | CSP has no `'unsafe-eval'` | Apply the three `EVAL_FREE_REWRITES` (named wrapper, dynCall invoker, embind invoker); test with `--disallow-code-generation-from-strings` yields identical subset bytes |
| Worker probe via blob URL | `worker-src` allows `blob:` not `data:` | In `pica` and `image-blob-reduce` dist: replace data-URL worker with `URL.createObjectURL(new Blob([atob(code)],{type:'text/javascript'}))` |
| Obsidian element IDs | Obsidian Text Elements reference `^id`; needs 8 alphanumeric chars | Inject `nanoid` `customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 8)` and use it when `document.documentElement.dataset.document === "markdown"`, else original ID generator |
| Hide library "browse" button | It links to an external site; app is offline | CSS: `.library-menu-browse-button { display:none !important }` (also `connect-src` would block it) |

The editor sets `document.documentElement.dataset.document = 'markdown'` before Excalidraw mounts when the active tab is an `.excalidraw.md` document, and clears it otherwise (replaces Orca's `markdown.html` entry page). `image`/`json` need no attribute.

Fonts: copy all Excalidraw dist font families except skipped ones into the renderer's static assets; set `EXCALIDRAW_ASSET_PATH` accordingly.

### 7.3 `<Excalidraw>` props (per active tab)

| Prop | Value | Source in plugin |
| --- | --- | --- |
| `initialData` | `restore(scene, null, null, { repairBindings: true })` with saved appState; if the tab has a kept view, `appState` also carries `{scrollX, scrollY, zoom:{value}}`; otherwise `scrollToContent: true` | `editor.jsx` `initialData`, `restoreScene` |
| `excalidrawAPI` | stores API in ref + state; used for library hook (`useHandleLibrary`) | same |
| `onChange(elements, appState, files)` | view keeper; theme pick detection; `sceneVersion` baseline logic; `doc.change(editedScene(...))`; `picture?.schedule()` | same |
| `onLinkOpen` | `event.preventDefault()`; element link → `api.scrollToContent(link,{animate:true})`; `http(s):`/`mailto:` → `opener.openUrl`; other schemes ignored with toast | adapted (`orca.shell.openExternal` → `HostBridge`/opener) |
| `validateEmbeddable` | `false` (embeds render statically offline; CSP `frame-src 'none'`) | parity |
| `aiEnabled` | `false` | parity |
| `theme` | effective theme (`light`/`dark`) | parity |
| `langCode` | resolved canvas language | parity |
| `viewModeEnabled` | `doc.readOnly` (decode-error docs only) | parity |
| `UIOptions` | `canvasActions: { loadScene:false, saveToActiveFile:false, export:false, saveAsImage:false, toggleTheme:true, changeViewBackgroundColor:true, clearCanvas:true }`, `tools:{ image:true }` | adapted (§5.5) |
| children | `MainMenu` (items below), `WelcomeScreen` (hints + "Pick a tool and start drawing") | parity |

Main menu (`MainMenu` children, order): **Export image…** (Ctrl/Cmd+Shift+E) · **Save As…** (Ctrl/Cmd+Shift+S) · **Search…** · **Help** · **Reset canvas** · separator · **Theme** submenu with System / Light / Dark radio (`ToggleTheme allowSystemTheme`) · **Change canvas background** · separator · **Picture in this file** (image formats only, hidden when read-only): `Scale` (label shows current, e.g. `2×`; cycles 1→2→3→1), `Background` (shows On/Off), `Dark mode` (shows On/Off). Picture items call `event.preventDefault()` to keep the menu open and mirror the plugin's `pick()`: `rememberLook`, `doc.change({ ...doc.value, look: next, stale: true })`, `picture.schedule()`.

### 7.4 `onChange` baseline (must match plugin)

- `sceneVersion = [hashElementsVersion(elements), viewBackgroundColor, gridModeEnabled, gridSize, gridStep, Object.keys(files).length].join(':')`.
- `shown` ref starts `undefined`. `version = appState.isLoading ? shown.current : sceneVersion(...)`.
- If `shown.current !== undefined && version !== shown.current` → `doc.change(editedScene(doc.value, { elements, appState: pickSavedAppState(appState), files }))` and `picture?.schedule()`.
- `shown.current = version`. On any outside replacement `shown.current` resets to `undefined` (the first change after load only sets the baseline, so opening or reloading never dirties).
- Theme: track `reportedTheme` ref; when `appState.theme !== reportedTheme.current`, update it and, if it differs from the current `theme` prop, persist it as the new preference (handles Shift+Alt+D). Ignore the one echo report after the prop changes.

### 7.5 Outside replacement into the canvas (`onReplace`)

Port of plugin `useEffect` in `App`: reset `shown`; if no API yet or either scene has `error`, remount the canvas with a new `mountKey`; otherwise `restore(scene)`, `api.addFiles(Object.values(restored.files))`, `api.updateScene({ elements: restored.elements, appState: pickSavedAppState(restored.appState), captureUpdate: CaptureUpdateAction.NEVER })`, `api.history.clear()`. The viewport is not touched.

### 7.6 Serialization

`serialize(scene) = serializeAsJSON(getNonDeletedElements(scene.elements), scene.appState, scene.files, 'local')`. `encodeScene` then restores `scene.source` via `withExcalidrawSceneSource` (JSON/SVG/PNG) or re-injects full `appState` + `source` for Markdown ([03](03-file-formats.md)).

## 8. Repository layout

```
flowdraw/
├─ README.md                       # index (this spec set lives in docs/)
├─ docs/                           # these specifications
├─ packages/
│  └─ core/                        # pure TypeScript, zero React/Tauri imports (DOM allowed only in look/measure helpers, injected)
│     ├─ src/
│     │  ├─ scene.ts               # parse/validate, source preservation, EMPTY_EXCALIDRAW_SCENE
│     │  ├─ obsidian-markdown.ts   # find/read/write Obsidian drawing, Text Elements
│     │  ├─ image.ts               # payload encode/decode, SVG/PNG embed/extract, PNG chunks, look bytes, blanks
│     │  ├─ codec.ts               # decodeScene, decodeImageScene, encodeScene, editedScene, SAVED_APP_STATE, pickSavedAppState
│     │  ├─ merge.ts               # mergeScenes, sameElement, live
│     │  ├─ look.ts                # Look type, defaults, SVG look, PNG look heuristic, newLook/rememberLook storage-agnostic
│     │  ├─ theme.ts               # preference parsing, effectiveTheme
│     │  ├─ paths.ts               # formatOfPath, contentKindOf, supported extensions, dedupe names
│     │  └─ templates.ts           # blank drawings / dedupe "Untitled N"
│     └─ test/                     # ported plugin tests + additional cases (§9.2)
├─ apps/
│  └─ desktop/
│     ├─ src-tauri/                # Rust: commands, watcher, app-data kv, dialogs, single-instance, menu
│     ├─ build/excalidraw-patches.ts
│     ├─ src/
│     │  ├─ main.tsx, App.tsx
│     │  ├─ host/                  # HostBridge, TauriHost, MemoryHost
│     │  ├─ doc/                   # DocumentManager, DocSession, PictureSync, picture-render, view-state
│     │  ├─ editor/                # ExcalidrawEditor.tsx, globals.ts, menu.tsx, editor.css, clipboard-fallback.ts
│     │  ├─ workspace/             # Sidebar, FileTree, TabStrip, StatusBar, StartScreen, Banners, palette
│     │  ├─ dialogs/               # ExportDialog, SettingsDialog, AboutDialog, RenameDialog, ConfirmDialog
│     │  ├─ services/              # settings, library, recents, session, commands registry, i18n
│     │  └─ stores/                # Zustand stores
│     ├─ e2e/                      # Playwright (web + MemoryHost), tauri-driver smoke
│     └─ vite.config.ts
└─ scripts/notices.mjs             # THIRD_PARTY_NOTICES.txt generation
```

## 9. Deliberate differences from the plugin

| Area | Plugin (Orca) | flowdraw | Why |
| --- | --- | --- | --- |
| Host | `orca.document.session`, `orca.files.saveAs`, buffer/dirty owned by Orca | `DocSession` in renderer + Rust `fs_*`; same semantics ([04](04-document-model.md)) | No Orca available |
| Auto-save | Orca global "Auto Save Files" setting; PNG bytes not auto-saved | Own setting, default ON 1 000 ms, applies to all formats including PNG | App owns writes; uniform behaviour is simpler and safer |
| Theme storage | `localStorage` keys `orca-excalidraw-theme`, library `orca-excalidraw-library`, look `orca-excalidraw-picture-look` | `settings.json` (`theme`, `lastLook`), `library.json` | Survives cache clearing, inspectable, shared by design |
| PNG look tEXt keyword | `orca-excalidraw-look` | Writes `flowdraw-look`; reads `flowdraw-look` then `orca-excalidraw-look` | Own namespace; still opens Orca-saved PNGs with exact look |
| Exports | Excalidraw menu Export / SaveAsImage through replaced `browser-fs-access` | Own Export image dialog + Save As | No downloads/browser-fs-access in Tauri; richer options |
| Frame concerns | `frame: isolated`, 10 MiB file cap, entry HTML per format, `window.orca` feature detection | Single SPA; `data-document` attribute toggled; no feature detection | Different runtime |
| Conflict handling for PNG | Orca opens PNG as binary → outside change shows banner, never merges | Same: PNG never merges (reload if clean, banner if dirty) | Parity; PNG merge would require redraw of theirs anyway |
| Outside change with clean doc | Orca host replaces buffer | Replace canvas without moving viewport, clear history, toast "Reloaded from disk" | Explicit UX feedback |
| Error screen | Plain message "Switch to Source" | Message + **Reveal in folder**, **Try again**, **Close tab** | No "Source" mode in flowdraw |
| Deleted on disk | Orca file-changed banner | Dedicated banner: keep editing until save (recreates) or close | Clear standalone semantics |
| Read-only | Host can mark buffer read-only | Only decode-error docs are read-only; write failures surface as toasts | No host read-only concept |

## 10. Architecture decision records (summary)

- **ADR-01 Tauri 2 over Electron.** Small binaries, native webviews, Rust file layer; cost: three webview engines to test → mitigated by Playwright web runs on Chromium + WebKit and platform smoke tests.
- **ADR-02 Document semantics in renderer TypeScript.** Needed for Excalidraw's serializer and exporters; keeps Rust dumb and avoids duplicating format logic. Cost: file writes cross IPC (cheap: ≤ a few MB typical, PNGs maybe 10s of MB; Tauri IPC handles binary via `tauri::ipc::Response`/raw bytes).
- **ADR-03 Own document session rather than reusing Orca's contract.** The plugin's `session.ts` behaviour is re-expressed as an explicit state machine with the same debounce (250 ms), encode/merge/flush rules, so the existing tests can be ported 1:1 with a `MemoryHost`.
- **ADR-04 Auto-save default ON, including PNG (D5).** The standalone app has no external host saving; users expect documents to persist. Explicit Ctrl+S still forces an immediate save.
- **ADR-05 App-data JSON files (D6).** See §6.
- **ADR-06 Own Export dialog (D7).** Removes `browser-fs-access` dependency and download behaviour that Tauri webviews handle inconsistently.
- **ADR-07 Patch Excalidraw dist at build time (not runtime).** Same approach as the plugin; every patch fail-fast.
- **ADR-08 Native window frame + in-window tabs.** Avoids custom title-bar per-platform bugs; native menu only on macOS where it is expected.

## 11. Build, packaging, release

- `pnpm build` → Vite builds renderer (`apps/desktop/dist`), runs notice generation and bundle checks; `tauri build` → installers.
- Targets: Windows NSIS `.exe` + MSI (x64; arm64 SHOULD), macOS `.dmg`/`.app` (universal, min 12.0), Linux AppImage + `.deb` (WebKitGTK 4.1).
- File associations registered in `tauri.conf.json` for `excalidraw` (`.excalidraw`, `.excalidraw.json`), `excalidraw-md`, `excalidraw-svg`, `excalidraw-png`; icons per type.
- `THIRD_PARTY_NOTICES.txt` generated from the production dependency tree (npm + Rust crates + Excalidraw fonts/subsetter), shown in About → Open-source licences.
- Reproducibility: lockfile + `pnpm install --frozen-lockfile`; bundle budgets in CI (renderer entry ≤ 3 MB gzip initial; lazy chunks for Mermaid/locales; each asset file < 10 MB unless fonts justify — mirror plugin guard at 10 MiB per emitted file).
- No telemetry, no update checker.
