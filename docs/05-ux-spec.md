# 05 — UX Specification

## 1. Window & layout

Native window frame (title bar with system controls). Minimum size 960×600, default 1280×800; size/position restored via `window-state`. One window.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  ▣ flow.  │ Architecture.excalidraw ● │ Sprint 14.excalidraw.md │ +          │  ← tab strip (38 px)
├────────────────────┬─────────────────────────────────────────────────────────┤
│ WORKSPACE ▾        │                                                         │
│ ▾ Q4 Planning      │  ▣ flow.                    [☰ canvas menu inside canvas] │
│   ▸ diagrams       │                                                         │
│   Architecture.…   │                                                         │
│   Sprint 14.…  ●   │                Excalidraw canvas                        │
│ RECENT             │                                                         │
│  flow.excalidraw   │                                                         │
│                    │                                                         │
├────────────────────┴─────────────────────────────────────────────────────────┤
│ Architecture.excalidraw · JSON                      Saved  ·  100%  ·  ☰     │  ← status bar (24 px)
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Tab strip** (always visible): app button "☰" (Windows/Linux; opens the app command menu), scrollable tabs, `+` button (New drawing). On macOS the app menu lives in the native menu bar and the app button is hidden.
- **Sidebar** (left, 260 px default, resizable 180–480, collapsible `Ctrl+B`; state in `settings.sidebarOpen/sidebarWidth`). Sections **Workspace** (only when a folder is open) and **Recent**. When no folder is open the Workspace section shows an "Open folder…" button and a hint.
- **Main area**: banners (if any) above the canvas; canvas fills the rest. No tabs open → Start screen (§4).
- **Status bar**: left = format badge (`JSON`, `MD`, `SVG`, `PNG`) + path (workspace-relative when inside root, middle-elided, tooltip full path; "Unsaved drawing" for untitled). Right = save status (`Saved`, `Saving…`, `Unsaved changes`, `Save failed — retry`, `Updating picture…`), zoom percentage, theme indicator icon. Clicking the save status invokes Save.

## 2. Tab strip

- One tab per open document. Contents: 16 px format icon, title (= file name; untitled = `Untitled`, `Untitled 2`, …), state marker. Title tooltip = full path or "Not saved yet".
- **State marker** (single, highest priority first): `⚠` conflict → `⊘` deleted on disk → `◌` picture updating (stale, drawn within budget/async) → `●` dirty/unsaved → nothing (clean).
- Active tab highlighted; inactive tabs dimmed slightly. Overflow scrolls horizontally (wheel, trackpad, or drag). Tabs can be reordered by dragging (SHOULD).
- Interactions: click activates (mounts its canvas; previous canvas unmounts, its `DocSession` stays alive); middle-click or `×` closes; `Ctrl+W` closes active; `Ctrl+Tab` / `Ctrl+Shift+Tab` / `Ctrl+PageDown` / `Ctrl+PageUp` cycle; `Ctrl+Shift+T` reopens the most recently closed tab if its file still exists (SHOULD).
- Context menu: Close, Close Others, Close All, Close Saved (clean tabs only), Rename… (`F2`), Copy Path, Copy Relative Path (if in workspace), Reveal in File Explorer/Finder.
- Opening a file that is already open (by path) activates the existing tab instead of duplicating it.
- Tab title updates instantly on in-app rename/Save As. On external rename (clean doc followed per [04](04-document-model.md) §7.4) the title updates too.

## 3. Sidebar

### 3.1 Workspace tree

- Header: workspace folder name, buttons: **New drawing in folder** (creates `Untitled.excalidraw`/`Untitled N.excalidraw` in the root or selected folder, opens the tab, and saves it immediately as an empty drawing — no dialog), **Collapse all**, **Close folder**.
- Shows directories that contain drawings (directories without any are hidden) and the four recognized file types (§[03](03-file-formats.md) §1). Hidden/system directories and temp files are never listed. Lazy loading on expand; expansion state kept while the app runs.
- File icons by format: JSON = violet pen-square, MD = note-with-pen, SVG = teal `</>` image, PNG = amber image. Directories use a folder icon; expanded folders rotate it.
- Interactions: single click on a file opens or activates its tab; double-click on a folder toggles; chevron toggles; keyboard: `↑/↓` move, `→` expand / `←` collapse, `Enter` open (full tree ARIA pattern, one roving tabindex).
- Context menu: file → Open, Open to the Side (opens in a new tab and activates; single-window so simply Open), Rename… (`F2`), Delete… (to OS trash; confirm dialog naming the file), Reveal in File Explorer/Finder, Copy Path, Copy Relative Path. Folder → New Drawing, Reveal, Copy Path, Collapse All.
- Watcher-driven: creates/renames/deletes/edits from outside refresh the affected directory (and ancestors' visibility) without collapsing anything. If the active tab's file is deleted or renamed away it follows [04](04-document-model.md) §7.4.
- **Rename** (`F2`) is the in-app conversion path: the dialog is pre-filled with the full file name (extension included) and shows the current format. Changing the extension to another supported one shows the conversion note ([03](03-file-formats.md) §7.4) under the field; JSON/SVG/PNG targets take effect on save (tab becomes dirty, picture may be drawn); markdown→other asks for confirmation that note-only data is dropped. Collision with an existing path → inline error "A file named … already exists." Empty name or illegal characters (`<>:"/\|?*`) → inline error.
- **Delete** moves to the OS trash only (never permanent delete). Open tabs for the deleted file go through the `deleted` banner flow.

### 3.2 Recent

- Up to 20 entries, newest first: title, parent folder (elided), relative time. Click opens (missing file → toast "File no longer exists" and entry removed). Context menu: Open, Remove from list, Reveal, Copy Path. "Clear recent" button in section header. Also exposed in the app menu → Open Recent and the start screen.

## 4. Start screen (no tabs open)

Centered column (max width 640 px):
- Wordmark **flowdraw**, tagline "Excalidraw drawings in local files".
- Primary actions: **New drawing** (`Ctrl+N`), **Open file…** (`Ctrl+O`), **Open folder…** (`Ctrl+Shift+O`).
- **Recent** list (if any), same item design as sidebar; missing files hidden here and pruned on next save.
- If a workspace is open but no tab: line "Or pick a drawing from *<folder>*".
- With no recent files: one-line hint "Drawings are plain `.excalidraw`, `.excalidraw.md`, `.excalidraw.svg` and `.excalidraw.png` files. Open one, or start a new drawing."

## 5. Commands and shortcuts

App shortcuts use `Ctrl` on Windows/Linux and `Cmd` on macOS. Excalidraw's own canvas shortcuts (tools, undo/redo, zoom, pan, duplicate, etc.) are untouched; app shortcuts are handled at window level before/around the canvas and never fire while a text input inside the canvas has focus with a plain key (only modifier combos).

| Command id | Label | Shortcut | Notes |
| --- | --- | --- | --- |
| `file.new` | New Drawing | `Ctrl+N` | Untitled `.excalidraw` tab |
| `file.open` | Open File… | `Ctrl+O` | Multi-select dialog, filters to 4 formats; opens each as a tab |
| `file.openFolder` | Open Folder… | `Ctrl+Shift+O` | Sets workspace root; adds to recent? (folders are not in recents) |
| `file.save` | Save | `Ctrl+S` | Conflict → focus banner; deleted → recreate |
| `file.saveAs` | Save As… | `Ctrl+Shift+S` | Dialog + optional conversion |
| `file.exportImage` | Export Image… | `Ctrl+Shift+E` | Export dialog (§6) |
| `file.closeTab` | Close Tab | `Ctrl+W` | Prompt if dirty |
| `file.closeWindow` | Close Window | `Ctrl+Shift+W` | Same as window close (prompts) |
| `file.revert` | Revert File from Disk | — | Confirm; discards local edits |
| `file.rename` | Rename… | `F2` | Active tab's file |
| `file.delete` | Move to Trash… | — | Confirm |
| `file.reveal` | Reveal in File Explorer/Finder | — | |
| `file.copyPath` | Copy Path | — | |
| `view.toggleSidebar` | Toggle Sidebar | `Ctrl+B` | |
| `view.commandPalette` | Command Palette… | `Ctrl+K` (`Ctrl+Shift+P`) | |
| `view.quickOpen` | Go to File… | `Ctrl+P` | Workspace drawings + recents |
| `view.settings` | Settings… | `Ctrl+,` | |
| `view.themeLight` / `Dark` / `System` | Theme: Light/Dark/System | `Shift+Alt+D` toggles Light↔Dark (Excalidraw's binding) | Persisted preference |
| `view.toggleTree`? | — | — | (sidebar covers it) |
| `tab.next` / `tab.previous` | Next / Previous Tab | `Ctrl+Tab` / `Ctrl+Shift+Tab` (also `Ctrl+PageDown/Up`) | |
| `help.shortcuts` | Keyboard Shortcuts | — | Read-only list dialog |
| `help.about` | About flowdraw | — | Version, licences |
| `app.quit` | Quit | native (`Alt+F4`, `Cmd+Q`) | |

Undo/redo, cut/copy/paste, select-all remain Excalidraw's. Editing the Rename field uses normal text editing; `Enter` confirms, `Esc` cancels.

## 6. Command palette, quick open, Export dialog

### 6.1 Command palette (`Ctrl+K`)

- Overlay centered at top (48 px from top, width 560 px). Single input; list below, grouped **Commands**, **Files**, **Recent** (commands first when the query matches command labels, files when it looks like a path). Fuzzy match (subsequence) with match highlighting; max 50 items.
- Each row: icon, label, shortcut hint (commands) or relative folder (files). `↑/↓` move, `Enter` run, `Esc` close, click run; `Ctrl+Enter` on a file opens without closing the rest of the palette? (not needed — simply run).
- Includes every command in §5 that is currently valid; invalid commands (e.g. Save with no tab) hidden.
- Quick open (`Ctrl+P`) opens the same overlay pre-filtered to files (query syntax `>` switches to commands, as in editors; MAY).

### 6.2 Export Image… dialog

Modal, width 420 px. Title "Export image". Fields:

| Field | Control | Default (`settings.lastExport`) |
| --- | --- | --- |
| Format | Segmented: PNG / SVG | `png` |
| Scale | Segmented: 1× / 2× / 3× | `2` |
| Background | Switch | on |
| Dark mode | Switch | off |
| Embed scene | Switch + helper "Lets Excalidraw and flowdraw reopen the image with its drawing." | on |

- Buttons: Cancel, **Export…** (primary). `Enter` = Export, `Esc` = Cancel. Export disabled while running; spinner + "Exporting…" if it takes > 300 ms.
- Export… runs `exportToBlob` (PNG) or `exportToSvg` (SVG) with `{ elements: nonDeleted, appState: { ...scene.appState, exportBackground, exportWithDarkMode, exportScale, exportEmbedScene: embedScene }, files: scene.files, exportPadding: 10 }`, then `dialog_save_as({ suggestedName: '<baseName>.<ext>', defaultDir: dirname(doc) })`; writes with `fs_write(expected:null)`; success toast "Exported <name>"; cancel is silent; failure toast "Export failed: <message>". The document, its dirty flag and recent list (for exports) are unchanged.
- Settings `lastExport` updated on a successful export.
- The canvas menu's **Export image…** and `Ctrl+Shift+E` open this dialog. Exporting works in every state except `error`.

## 7. Themes & appearance

- Preference `theme: 'system' | 'light' | 'dark'` (default `system`). `system` follows the OS appearance (Tauri window theme / `prefers-color-scheme`), updating live.
- The **same** preference themes the app chrome (sidebar, tabs, dialogs, banners) and the Excalidraw canvas (`theme` prop `light`/`dark`). It is stored in `settings.json`, shared by every document and window. Changing it never marks a document dirty and never writes to a drawing file.
- Entry points: canvas menu ☰ → **Theme** submenu with radio items System / Light / Dark; Settings → Appearance; `Shift+Alt+D` (Excalidraw's shortcut) toggles and persists the explicit pick. Registered in [02](02-architecture.md) §7.4 to catch both the menu and the shortcut.
- **Image files keep an independent picture dark mode**: an `.excalidraw.svg`/`.excalidraw.png` picture is drawn light or dark according to its *look* (`Dark mode` under **Picture in this file**), not the canvas theme. Changing the canvas theme only changes how the canvas around/inside the editor is shown.
- Exports use their own **Dark mode** switch (§6.2), independent of the canvas theme.
- Chrome design tokens (CSS custom properties, `[data-theme="light|dark"]` on `<html>`):

| Token | Light | Dark |
| --- | --- | --- |
| `--fd-bg` | `#ffffff` | `#121212` |
| `--fd-bg-sidebar` | `#f7f7f9` | `#1b1b1f` |
| `--fd-bg-elevated` | `#ffffff` | `#232329` |
| `--fd-border` | `#e3e3e8` | `#2e2e36` |
| `--fd-text` | `#1b1b1f` | `#e6e6ea` |
| `--fd-text-muted` | `#6b6b76` | `#9a9aa5` |
| `--fd-accent` | `#6965db` (Excalidraw violet) | `#a8a5ff` |
| `--fd-danger` | `#c92a2a` | `#ff8787` |
| `--fd-warning-bg` | `#fff4e6` | `#3a2c1a` |

- The app starts with `<html data-theme>` resolved before first paint (read `settings` synchronously before mounting React) so no light flash appears in dark mode.

## 8. Shape library

- Excalidraw's library sidebar (`useHandleLibrary({ excalidrawAPI, adapter })`) with adapter `load()` → parse of `library.json` (or `null` if absent/unreadable) and `save(data)` → `kv_save('library', data)`; write failures throw `The library could not be kept: <message>`, which Excalidraw surfaces.
- Unreadable `library.json`: rename to `library.corrupt-<ts>.json`, log, return `null` (Excalidraw default library is used); never silently overwrite the corrupt copy.
- Shared by all documents (every tab uses the same adapter). Because v1 has a single window, cross-window `storage`-event synchronization is replaced by store subscription; if multi-window ships, `BroadcastChannel('flowdraw')` messages `{ type:'library' }` / `{ type:'settings' }` keep windows in step.
- Library menu's "Browse libraries" button (external site) is hidden via CSS. Adding items with large images that exceed a reasonable file size shows the adapter error; the previous library stays intact.
- Settings → Library: "Open library folder", "Reset library…" (confirm; removes `library.json`, restores defaults).

## 9. Language & i18n

- **Canvas language**: `settings.canvasLanguage` = `'system'` (default) or an Excalidraw language code. Resolution order: explicit setting → app language if not `system` → OS/browser languages (`navigator.languages ?? [navigator.language]`) → `defaultLang`. Matching: case-insensitive exact code first, then base-language match against `languages` from `@excalidraw/excalidraw` (port of `pickLanguage`). Unknown codes fall back to `en`.
- **App language**: `settings.appLanguage` = `'system' | 'en'` in v1. Chrome strings go through a typed message catalog (`t('command.file.save')`) so additional locales are data-only; all system strings live in the catalog (no literals in components). Excalidraw's lazy locale chunks are bundled locally (no CDN).
- Changing canvas language remounts the canvas? No — the `langCode` prop is updated; Excalidraw re-renders its UI. Documents are not dirtied.

## 10. Canvas menu (inside Excalidraw) — exact contents

Hamburger `☰` rendered by our `<MainMenu>` children (replaces Excalidraw's default items):

1. **Export image…** (`Ctrl+Shift+E`)
2. **Save As…** (`Ctrl+Shift+S`)
3. **Search…** (Excalidraw command palette)
4. **Help** (Excalidraw help dialog)
5. **Reset canvas** (Excalidraw clear-canvas confirm)
6. *separator*
7. **Theme** ▸ System / Light / Dark (radio; uses `ToggleTheme allowSystemTheme`)
8. **Change canvas background** (Excalidraw colour picker)
9. *separator* (image documents only, hidden in `error`/`deleted`? shown except `error`)
10. **Picture in this file** group:
    - **Scale** — shortcut hint shows current, e.g. `2×`; selecting cycles 1× → 2× → 3× → 1×
    - **Background** — hint `On`/`Off`; toggles
    - **Dark mode** — hint `On`/`Off`; toggles
    Selecting keeps the menu open (`preventDefault`), stores the new look as `settings.lastLook`, sets `scene.look = next`, `stale = true`, schedules a redraw.

Welcome screen (new/blank drawings): Excalidraw logo, heading "Pick a tool and start drawing", hints for toolbar, menu ("Export, search, help, theme and canvas background"), and help.

## 11. Links

- **Element links** (`isElementLink(link)`): `api.scrollToContent(link, { animate: true })`.
- **External links** matching `/^(https?|mailto):/i`: open with the system default handler via `tauri-plugin-opener`; no in-app confirmation. Failure → toast "Couldn't open the link".
- Any other scheme (`file:`, `javascript:`, `smb:`, custom) is ignored with toast "Only http, https and mailto links can be opened." No link is ever opened inside the app webview.

## 12. Banners, error panel, toasts

### 12.1 Conflict banner (top of canvas area, amber, `role="alert"`)
"**This file changed on disk in a way flowdraw can't merge.** Your unsaved changes are still here." Buttons `Keep my version` (primary), `Use disk version`, `Save mine as copy…`. Behaviour in [04](04-document-model.md) §8. Stays until resolved. When more than one conflict exists, each tab shows its own banner (only the active tab's is visible).

### 12.2 Deleted-on-disk banner
"**`<name>` was deleted or moved on disk.**" + explanation "Saving will recreate it." Buttons `Save to recreate` (primary), `Close tab`. Session is in `deleted` state; auto-save suspended.

### 12.3 Error panel (document in `error` state; replaces the canvas)
Centered card (max 480 px):
- Icon + heading "Cannot display this file as an Excalidraw drawing"
- Message: the decoder error, e.g. `the PNG has no embedded Excalidraw scene (export it from Excalidraw with "Embed scene" on).`
- Actions: **Reveal in folder** (primary), **Try again** (re-reads and decodes), **Close tab**.
- For `.excalidraw.md` errors, a secondary line: "A note needs a `## Drawing` block with a `json` or `compressed-json` fenced block."
- The tab shows a `⚠` marker; the sidebar keeps the file listed.

### 12.4 Toasts
Bottom-right stack (max 3, newest at bottom): icon, message, optional action (e.g. "Retry"), close button. Info/success auto-dismiss after 5 s, errors after 8 s; pause on hover/focus. `role="status"` for info/success, `role="alert"` for errors. Messages are specific: "Saved", "Exported flow.png", "Merged changes from disk", "Reloaded from disk", "Couldn't save flow.excalidraw: permission denied", "Couldn't update the picture in this file: <reason>", "The file is not a supported Excalidraw file."

## 13. Dialogs

- **Rename…** (§3.1): name field with extension, format note, conversion warning where applicable, inline validation, buttons Cancel / Rename.
- **Delete**: "Move `<name>` to the Trash?" (Cancel / Move to Trash), with "Don't ask again for this session" not offered (keep simple).
- **Confirm unsaved changes** (close tab / quit): "Save changes to `<name>` before closing?" Buttons **Save**, **Don't Save**, **Cancel**; on quit with multiple dirty docs, add **Save All** (saves sequentially, untitled docs prompt for a location) and show "1 of 3" progress when saving several.
- **Settings** (modal, 720×520, sidebar of sections):
  - *General*: Auto-save (switch, default on), Auto-save delay (number ms 300–10000, default 1000; disabled when auto-save off), Restore last session (switch, default on), App language (System default | English).
  - *Appearance*: Theme (System/Light/Dark).
  - *Editor*: Canvas language (System default | follow app | all Excalidraw languages), Default export settings (opens same controls as Export dialog, stored in `lastExport`).
  - *Library*: Open library folder, Reset library….
  - *About*: version, build commit, "Excalidraw © Excalidraw team, MIT", "Orca Excalidraw plugin behaviours ported under MIT", "Not affiliated with Orca, Stably, Obsidian or Excalidraw", button **Open-source licences** (shows `THIRD_PARTY_NOTICES.txt` in a scrollable viewer), "flowdraw stores nothing outside this computer".
  - Changes apply immediately (no OK button); Close button / `Esc`.
- **Keyboard shortcuts**: read-only table grouped by App / Canvas (canvas part links to Excalidraw's help).
- All dialogs: focus trap, initial focus on first field or primary button, `Esc` cancels, `Enter` submits when valid, return focus to opener.

## 14. Drag-and-drop, OS integration

- **Drag files/folders onto the window**: `.excalidraw*` files → open as tabs; a folder → open as workspace (if no workspace open) or open the drawings inside as tabs? — *decision*: a single dropped folder becomes the workspace root; supported files open as tabs. Unsupported files → toast. Dropping while the canvas is active over the canvas: Excalidraw itself handles dropped **images** (PNG/JPEG/SVG/GIF/WebP not named `*.excalidraw.*`) by embedding them into the drawing — the window-level handler ignores events Excalidraw already consumed (`event.defaultPrevented`) and never intercepts drops on the sidebar (always open).
- **File associations** (installer-registered): `.excalidraw`, `.excalidraw.json`, `.excalidraw.md`, `.excalidraw.svg`, `.excalidraw.png` → open in flowdraw (Windows/macOS/Linux). "Open with flowdraw" for a file while another workspace is open opens the file as a tab without changing the workspace (outside-workspace tabs are allowed).
- **Single instance**: launching with paths forwards them to the running instance (`app://open-paths`) and focuses the window.
- **CLI**: `flowdraw [path…]` — files open as tabs, the first directory becomes the workspace.
- **Recent documents**: listed in app menu, start screen, sidebar; on macOS also the dock menu (SHOULD).
- **Drag out of the canvas** of image content and native context menus are Excalidraw's default behaviour; system clipboard for shapes falls back to the ported `clipboard-fallback` only if platform testing shows clipboard writes are refused.

## 15. Accessibility

- App chrome meets WCAG 2.1 AA for contrast in both themes; focus visible (2 px accent outline) on all interactive elements; no keyboard traps.
- ARIA: tab strip (`tablist`/`tab`/`tabpanel`, arrow-key navigation between tabs when the strip has focus), tree (`tree`/`treeitem`, `aria-expanded`, `aria-level`), dialogs (`dialog`, `aria-modal`, labelled), palette (`combobox` + `listbox` + `option` with `aria-activedescendant`), banners (`alert`), toasts (`status`/`alert`), status bar polite live region announcing save state changes ("Saved", "Merged changes from disk").
- Respect `prefers-reduced-motion` for chrome transitions (palette fade, toast slide, scrollToContent animation → instant).
- Target sizes ≥ 24×24 px in chrome; tooltips for icon-only buttons with accessible names.
- Excalidraw's built-in canvas accessibility (keyboard navigation, ARIA on its UI) is kept intact; its language follows §9.

## 16. UX acceptance checklist (spot checks)

| # | Check |
| --- | --- |
| U-01 | Launch with empty state → start screen; `Ctrl+N` → tab `Untitled`; draw → tab shows `●`; `Ctrl+S` → save dialog, save → `●` clears, status "Saved" |
| U-02 | Type in the Rename dialog, `Esc` → no change; `Enter` → renamed, tab and tree update, handle moves |
| U-03 | Rename `a.excalidraw` → `a.excalidraw.png` → conversion note shown; after confirm tab icon is PNG, status shows picture updating, then dirty; `Ctrl+S` writes valid PNG with scene |
| U-04 | Open folder with nested drawings → only directories containing drawings are listed; unrelated files hidden; lazy expand works; keyboard tree navigation works |
| U-05 | Switch tabs with scroll/zoom changed → returning restores exactly the same scroll/zoom; file on disk never contains view state |
| U-06 | Theme → Dark: chrome and canvas dark immediately; relaunch stays dark; an image file's picture dark mode is unchanged |
| U-07 | Picture in this file → Scale shows `1×`, click → `2×`, menu stays open, picture redraws at 2× after idle |
| U-08 | Export 2× PNG dark background → file saved with dialog; drawing not dirtied, recent list unchanged |
| U-09 | Drop `.excalidraw` on window → opens as tab; drop `photo.png` on canvas → embedded into current drawing (Excalidraw), no tab opened |
| U-10 | External element link `https://example.com` opens in system browser; `file:///etc/passwd` does nothing but shows the toast |
| U-11 | Undecodable `.excalidraw.svg` → error panel with decoder message and 3 actions; fixing the file on disk while panel is open → auto-recovers with toast |
| U-12 | Palette `Ctrl+K` → type "export" → Export Image… runs; `Ctrl+P` → type name → opens file |
