# 04 — Document Model: buffer, saving, outside changes, merge, picture sync

This document specifies everything between "the canvas changed" and "bytes are on disk". It is the standalone equivalent of what Orca's host (`orca.document.session`) plus the plugin's `scene-sync.js`, `picture-sync.js` and `view-state.js` do together. Behaviour is defined so the plugin's session tests (port of `scene-sync.test.mjs`, `excalidraw-image.test.mjs`) run unchanged against flowdraw's `DocSession` + `MemoryHost`.

## 1. Terms & per-document state

Each open tab has exactly one **DocSession** (kept alive while the tab is open, even when the tab is not visible). Inactive tabs unmount their React canvas but keep the session, so background outside changes, auto-save and picture drawing keep working.

| Field | Meaning |
| --- | --- |
| `id` | stable tab id |
| `path` | absolute path on disk, or `null` for an untitled drawing |
| `format` | current editor format: `json` (covers `.excalidraw` and `.excalidraw.json`), `markdown`, `svg`, `png` |
| `value: Scene` | the current decoded scene the canvas shows (`doc.value`); for image formats includes `image` (last drawn picture), `stale`, optional `look` |
| `buffer: FileContent \| null` | encoded representation of what a save would write (text or bytes) |
| `disk: { snapshot: Snapshot; hash: string } \| null` | last known disk state of the file |
| `base: Scene \| null` | decoded scene corresponding to the last known disk content (first leg of the merge) |
| `dirty` | `buffer` differs from what is on disk, or untitled with edits; see §2 |
| `state` | `loading` → `ready` \| `error`; plus orthogonals `saving`, `conflict`, `deleted` (see §3) |
| `readOnly` | true only in `error` state or while a conflict banner blocks editing? (editing stays allowed in `conflict`; read-only only for `error`) |
| `view` | `{ scrollX, scrollY, zoom }` kept per tab, never written to the file (§10) |
| `failure` | last save failure `{ reason, message, at }` for status bar and retry logic |

`value` is authoritative for the canvas. `buffer` is derived: whenever a commit runs, `buffer = encodeScene(value, serialize)`. For image formats `encodeScene` embeds the scene in `value.image` (possibly stale) — so **the buffer always carries the newest scene even while the picture lags**.

## 2. Dirty rules

- **Bound document (has `path`)**: `dirty = !bufferEqualsDisk(buffer, disk)`. Comparing: for `png`, byte equality (or hash); for text, exact string equality. `disk` is updated on open, on successful save, after applying an outside change, and after Save As.
- **Untitled**: a fresh, untouched untitled tab is **clean** (closing it does not prompt). Any committed change makes it dirty; undo back to the blank scene does not need to clear it (acceptable), but a successful Save As binds a path and recomputes normally.
- Decoding/opening never dirties: the first canvas `onChange` after a load or replacement only sets the `shown` baseline (§[02](02-architecture.md) §7.4). A save of an unmodified file writes nothing (buffer equals disk; `save()` short-circuits for a clean document unless forced by "Keep my version").
- Selection, active tool, scroll, zoom, theme, and other non-saved app state never dirty a document; only the four `SAVED_APP_STATE` keys, elements, `files`, and (for images) `stale`/`image`/`look` do.
- `stale` and `look` are transient fields: they are not persisted inside the scene JSON (only `look` influences the picture and the PNG look chunk); a reopened image file has `stale:false` after a successful draw.

## 3. States

```
                 open / read ok                       outside replace (ok)
   ┌─────────┐ ───────────────► ┌───────┐ ◄───────────────────────────────┐
   │ loading │                  │ ready │                                 │
   └────┬────┘                  └─┬───┬─┘                                 │
        │ decode error            │   │ conflict arises (see §7)         │
        ▼                         │   ▼                                   │
   ┌─────────┐   disk now ok      │ ┌──────────┐  Keep mine / Use disk    │
   │  error  │ ──────────────────►│ │ conflict │ ────────────────────────┘
   │(readOnly)│                    │ └──────────┘
   └─────────┘                    │
                                  │ file removed while clean/dirty
                                  ▼
                            ┌──────────┐   explicit Save (recreates) / close
                            │ deleted  │ ─────────────────────────────────► ready / closed
                            └──────────┘
```

- `error`: shown as an error panel ([05](05-ux-spec.md) §12), `viewModeEnabled` for the canvas is forced on (`readOnly`), auto-save off. If the file later decodes successfully (outside change), the session moves to `ready` and loads it.
- `saving`: transient flag; concurrent saves are serialized through a single-writer queue (§5).
- `conflict`: banner visible; edits still allowed; auto-save suspended; Save triggers resolution flow (§8).
- `deleted`: banner visible; edits allowed; auto-save suspended until the user explicitly saves (recreating the file) or closes.

## 4. Edit pipeline (commit)

```
editor onChange ──► DocSession.change(scene)            (only when sceneVersion changed)
                      │ value = scene
                      │ schedule commit (250 ms debounce; resets on each change)
                      ▼
                   commit():  if commit in flight → mark rerun; await it
                      │ scene = value (snapshot)
                      │ buffer = encodeScene(scene, serialize)        timing.encodeMs measured
                      │ dirty = recompute (§2)                       notify stores
                      │ if dirty && autoSave && state==='ready' && path: arm auto-save timer (§6)
```

- **Debounce 250 ms** for encoding into the buffer (same as Orca's session). `flush()` forces a pending commit immediately and resolves when the buffer reflects the latest `value`; at most one commit runs at a time; changes made during a commit cause exactly one rerun.
- `encodeScene` failures (should be impossible for valid scenes) do not clear `dirty` or replace the last good buffer; they raise a toast `Couldn't encode the drawing: <message>` and retry on the next change.
- For image documents the editor calls `doc.change(editedScene(doc.value, { elements, appState: pickSavedAppState(appState), files }))` (marks `stale:true`) and then `picture.schedule()` (§9).
- `DocSession` counts `encodeMs`/`decodeMs` of the last encode/decode for picture-sync's budget arithmetic.

## 5. Saving

### 5.1 Triggers

| Trigger | Behaviour |
| --- | --- |
| `Ctrl/Cmd+S` | `save()` — immediate save (or Save As when untitled; in `conflict` → §8; in `deleted` → recreate with `expected:null`) |
| Auto-save | `save()` after `autoSaveDelayMs` (default 1 000 ms, setting 300–10 000) of no commits; armed only when dirty, `ready`, bound to a path, auto-save enabled |
| `Ctrl/Cmd+Shift+S`, File → Save As… | `saveAs(path?)` — native Save dialog if no path; may convert format (§[03](03-file-formats.md) §7.4); after success the tab binds to the new path and format |
| Keep my version (conflict) | `save({ force: true })` after §8 steps |
| Window close / quit | flush + `save()` for dirty docs after user confirms (§11) |

### 5.2 Save algorithm

```
async save({ force = false } = {}):
  if state === 'error' or readOnly: return
  if conflict: return resolveConflict('keepMine')            // §8
  if path === null: return saveAs()
  if !dirty && !force: return
  enter single-writer queue:
    if picture: await picture.settleSave()   // may commit fresh picture inside budget (§9); it
                                             // always leaves buffer carrying the current scene
    await commitNow()                         // flush pending canvas edit
    if !dirty && !force: return
    sent = buffer; sentSeq = changeCounter
    result = await host.write(path, sent, deleted ? null : disk.snapshot)
    if result.ok:
        disk = { snapshot: result.snapshot, hash: hash(result.snapshot) }
        base = valueForBase(sent)             // decode(sent); value is kept as-is to avoid remount
        deleted = false
        dirty = (changeCounter !== sentSeq) || !bufferEquals(buffers..., sent)
        failure = null
        schedule auto-save if still dirty
    else if result.reason === 'changed-on-disk':
        await handleOutsideChange()           // §7; may merge, conflict, or reload
        // if the merged result is dirty and auto-save is on, the merge arms the auto-save timer
    else:
        failure = result; dirty stays true; toast "Couldn't save <name>: <message>"; status bar shows error
```

- Every save writes **binary-decoded** content only through `host.write`; errors never drop dirty state. A save that fails while the PNG picture was held still leaves the file's scene current if an earlier write succeeded.
- If edits arrive while the write is in flight, the next commit sets dirty again and auto-save fires again; the file on disk always contains a complete, consistent document.
- **Auto-save failure retry**: on a non-conflict failure, retry once after 5 s, then again on the next edit or explicit save; show one toast per distinct failure.

### 5.3 `saveAs(path?)`

1. If `path` is null → `host.saveAsDialog({ suggestedName: suggestedName(), defaultDir: dirname(currentPath) ?? lastSaveDir })`; cancel → abort.
2. Compute target format from the chosen path extension. If it differs from `format`, confirm if note-only data would be dropped (§[03](03-file-formats.md) §7.4); then apply conversion (§7.4 there): keep scene, set new `format`, drop picture if target is `json`/`markdown` or if leaving `markdown` (new picture drawn for svg/png targets), set `stale` for image targets and `image:null`.
3. `await commitNow()`; encode with target format; `host.write(path, buffer, expected:null)`. On success rebind `path`, `format`, `disk`, `base`, `deleted=false`, dirty=false (or true if new picture pending), add to recent files, and let picture-sync draw if stale.
4. Suggested name: `<existing file name>` for bound docs; `Untitled.excalidraw` (or `Untitled N.excalidraw`) for untitled.

## 6. Auto-save

- Setting `autoSave` (default **true**, D5) and `autoSaveDelayMs` (default **1000**).
- Timer is armed after each commit that leaves the doc dirty and eligible (bound, `ready`, not `conflict`, not `deleted`, picture-sync already drew or is idle). Each new commit resets it.
- When it fires: `save()`. If the document is clean again (e.g. user undid via reload) do nothing.
- PNG documents are auto-saved like any other format. (Difference from Orca, where binary buffers are not auto-saved; documented in [02](02-architecture.md) §9.)
- Auto-save never creates a file for `deleted` or untitled documents.
- Window blur does not force a save; quit/close does.

## 7. Outside changes

### 7.1 Detection & filtering

Rust emits `fs://changed` batches (debounced 150 ms). `DocumentManager` maps events to open sessions by canonical path. An event is ignored when: it is in the watcher's own-write suppression window (§[02](02-architecture.md) §5.4); its snapshot hash equals `disk.hash` (nothing actually changed); or a save/rename initiated by the app is in progress for that path (the save path compares after write). Otherwise, for `modified` or `created` events on a `ready`/`error`/`conflict` document, flowdraw runs `handleOutsideChange()` (per-document serialization: coalesce events arriving during a running handler into one rerun).

### 7.2 `handleOutsideChange()`

```
content = await host.read(path)                       // ENOENT → treat as removed (§7.4)
outside = decodeForFormat(format, content)            // timing.decodeMs measured
if state === 'error':
    if !outside.error: adoptOutside(outside)           // recover, toast "Reloaded from disk"
    return
if state === 'conflict': update conflict.theirContent = content; refresh banner; return
await commitNow()                                      // "mine" includes every pending canvas edit
if !dirty:
    adoptOutside(outside)                              // §7.3
else if format === 'png':
    enterConflict(outside, content)                    // parity: PNG bytes are never merged
else if outside.error:
    enterConflict(outside, content)                    // can't merge unreadable disk content
else:
    mine = value
    merged = mergeScenes(base, outside, mine)          // §7.5
    buffer = encodeScene(merged, serialize)
    disk = { snapshot: content.snapshot, hash }
    base = outside
    value = merged
    notify editor onReplace(merged)                    // §[02] §7.5; viewport untouched, history cleared
    dirty = !bufferEquals(buffer, content)
    if !dirty: toast "Reloaded from disk" else toast "Merged changes from disk"
    if picture && merged.stale: picture.schedule()
    if dirty: arm auto-save timer (if enabled)
```

### 7.3 `adoptOutside(outside)`

- Clean document: `value = outside`, `base = outside`, `disk` updated, `buffer = re-encode?` No — the buffer becomes the disk content as read (or `encodeScene(outside)`; both decode identically). Set `buffer` to `encodeScene(outside, serialize)` for uniformity and `dirty=false`.
- Notify the editor through `onReplace(outside)`: canvas updates in place with frozen update, history cleared, **scroll/zoom unchanged**. If `outside.error`, the session moves to `error` (editor remounts into the error panel).
- For image formats the new `image` is the disk picture, `stale=false`.

### 7.4 Removal & outside rename

- `removed` (and an unpaired `renamed` old path): set `deleted=true`; show banner *"`<name>` was deleted or moved on disk."* Actions: **Save to recreate** (explicit `save({force:true})` with `expected:null`), **Close tab**. Auto-save suspended while `deleted`.
- `renamed` with `oldPath` pairing from the watcher: if the document is **clean**, follow the rename (rebind `path`, update recents/tree; toast "Renamed on disk"); if dirty, ignore the pairing and show the `removed` banner for the old path (the new path appears as a new file in the tree).
- A `created` event for a path that has no session is just a tree refresh. A `removed` for a folder removes it from the tree and triggers per-file removal handling for open docs inside it.

### 7.5 Three-way merge (normative; port of `mergeScenes`)

```ts
const live = (e) => (e && !e.isDeleted ? e : undefined)
const sameElement = (a, b) =>
  a === b || (a !== undefined && b !== undefined && a.version === b.version && a.versionNonce === b.versionNonce)

export function mergeScenes(base, outside, mine) {
  if (base.error || outside.error || mine.error) return outside   // callers guard errors (§7.2) before merging
  const byId = (s) => new Map(s.elements.map((e) => [e.id, e]))
  const [was, theirs, ours] = [byId(base), byId(outside), byId(mine)]
  const ids = [...new Set([...theirs.keys(), ...ours.keys()])]
  const elements = ids
    .map((id) => {
      const mineChanged = !sameElement(live(was.get(id)), live(ours.get(id)))
      return live(mineChanged ? ours.get(id) : theirs.get(id))
    })
    .filter(Boolean)
  const appState = { ...outside.appState }
  for (const key of SAVED_APP_STATE) {
    if (mine.appState[key] !== base.appState[key]) appState[key] = mine.appState[key]
  }
  const look = mine.look !== base.look && mine.look ? { look: mine.look } : {}
  return editedScene(outside, { elements, appState, files: { ...outside.files, ...mine.files }, ...look })
}
```

- `editedScene(outside, …)` keeps the **outside** format/picture/markdown/compressed/source fields, and for `svg`/`png` sets `stale:true` (the outside picture stays until PictureSync redraws). For `markdown`, appState merges into the outside scene's appState.
- Element identity is `id`; a change on "my" side is decided by comparing liveness + `version` + `versionNonce` with `base` (two different edits reaching the same version are distinguished by `versionNonce`; this is Orca issue "bug 5").
- Result element order: outside order first, then IDs only present in mine, in mine's order (from the `Set` union of `theirs` then `ours`).
- `files`: outside's files overlaid with mine's (mine wins on same key).
- `appState`: outside's saved keys, overridden field-by-field by any saved key where mine differs from base.
- `look`: mine's look wins only if it was changed from base and is set.

**Merge truth table** (for one element id; "live changes" means liveness/version/versionNonce differs):

| base | mine | outside | result | Note |
| --- | --- | --- | --- | --- |
| live A | unchanged | unchanged | A | |
| live A | unchanged | changed B | B | outside edit kept |
| live A | changed A′ | unchanged | A′ | my edit kept |
| live A | changed A′ | changed B | A′ | same-element conflict → mine wins (outside's B retained in disk history only) |
| live A | deleted | unchanged | — | my deletion kept |
| live A | deleted | changed B | — | deletion wins over outside modification |
| live A | changed A′ | deleted | A′ | my modification resurrects the element |
| live A | unchanged | deleted | — | outside deletion applied |
| absent | added X | absent | X | |
| absent | absent | added Y | Y | |
| absent | added X | added Y (same id) | X | mine wins |
| live A (deleted marker in base) | re-added/live | … | follows same rules with `live(base)=undefined` | |

Canvas settings (`viewBackgroundColor`, `gridModeEnabled`, `gridSize`, `gridStep`): outside value unless mine differs from base, then mine. Files: union, mine wins. Look: mine if changed.

### 7.6 Write-race: `changed-on-disk`

If `host.write` answers `changed-on-disk` (file changed between our last read and the write, including changes our watcher hasn't reported yet), flowdraw does **not** overwrite. It reads the new content and runs the same logic as §7.2 (clean → reload; dirty → merge or conflict; PNG → conflict). If the merge leaves dirty work, auto-save (if enabled) retries the write after the normal delay; otherwise the status bar shows "Unsaved changes" and the user saves again.

## 8. Conflict banner

When §7.2 enters `conflict`, a banner appears above the canvas (role `alert`, keyboard reachable):

> **This file changed on disk in a way flowdraw can't merge.** Your unsaved changes are still here.
> `[ Keep my version ]`  `[ Use disk version ]`  `[ Save mine as copy… ]`

- **Keep my version**: if picture → run `picture.settleSave()`, then `commitNow()`, write `buffer` with `expected: conflict.diskSnapshot`. Success → `base = decode(buffer)`, `disk` updated, `dirty=false`, `stale` handled as usual (if picture was held out, the doc becomes dirty again and auto-save writes it next), `state='ready'`, toast "Kept your version". If the write again returns `changed-on-disk` → stay in conflict with the newer disk content (banner stays).
- **Use disk version**: re-read disk; discard `mine` and buffer; `adoptOutside(outside)`; `state='ready'` (or `error` if undecodable). If dirty changes are discarded, no second confirmation is needed (explicit choice).
- **Save mine as copy…**: Save dialog (default `<name> (my copy).excalidraw`), writes current buffer in the chosen format to the new path (`expected:null`), then the tab rebinds to the copy with `state='ready'`, clean (or stale-pending). The original file is left exactly as the other side wrote it.
- While in conflict, `Ctrl+S` opens/focuses the banner (does not silently overwrite); auto-save is suspended; edits remain possible and simply change `mine`.
- Entering conflict never discards `mine`; `buffer` still holds mine.

## 9. Picture sync for `.excalidraw.svg` and `.excalidraw.png`

Direct port of `picture-sync.js` + `picture-render.js`. Constants: `IDLE_MS = 300`, `FLUSH_BUDGET_MS = 800`, `HOST_MS = 100` (IPC + write overhead estimate inside the save's 1 000 ms window), `PADDING = 10`, `SCALES = [1, 2, 3]`, `DEFAULT_LOOK = { scale: 1, background: true, dark: false }`.

### 9.1 State

`doc` (attached session), `timer`, `drawing` (in-flight promise or null), `failed` (scene object that threw last), `saving` (counter), `held` (`{scene, image}` drawn while saving), `timing` (`{encodeMs, decodeMs}` owned here, passed to the session), `disposed`.

`needsDrawing(scene) = !disposed && !scene.error && scene.stale === true && scene !== failed && scene !== held?.scene`.

### 9.2 Drawing on idle

- `schedule()` (called after every canvas edit, look change, merge, and on attach if stale): `clearTimeout(timer); timer = setTimeout(draw, IDLE_MS)` unless disposed.
- `draw()`: clears timer; if a draw is in flight returns it; reads `scene = doc.value`; if `!needsDrawing(scene)` returns. Otherwise runs `render(scene)` (i.e. `drawPicture`) serially:
  - success → `apply(scene, image)`: ignored if disposed or `doc.value !== scene`; if `saving > 0` → `held = { scene, image }`; else `doc.change({ ...scene, image, stale: false })` (which commits via §4; the buffer now carries the fresh picture).
  - failure → `failed = scene`; `onError(error)` → toast `Couldn't update the picture in this file: <message>` (once for that scene; not retried until the scene changes).
  - finally: `drawing = null`; if no timer is pending and `needsDrawing(doc.value)` → `schedule()`.

### 9.3 `drawPicture(scene)`

1. `look = await lookOf(scene)`: `scene.look` if valid; else if no picture, the last picked look (`settings.lastLook`, default `DEFAULT_LOOK`); else from the picture — SVG `readSvgLook`, PNG look chunk (`flowdraw-look` then `orca-excalidraw-look`) or heuristic (§[03](03-file-formats.md) §6.4); PNG results cached per byte identity.
2. `appState = { ...scene.appState, exportBackground: look.background, exportWithDarkMode: look.dark, exportScale: look.scale, exportEmbedScene: false }`; elements = non-deleted.
3. `svg`: `(await exportToSvg({ elements, appState, files: scene.files, exportPadding: 10 })).outerHTML`.
   `png`: `exportToBlob({ elements, appState, files, mimeType: MIME_TYPES.png, exportPadding: 10, getDimensions: (w, h) => ({ width: w * look.scale, height: h * look.scale, scale: look.scale }) })` → `Uint8Array(await blob.arrayBuffer())` → `notePngLook(bytes, look)`; remember the look for those bytes.

### 9.4 Save interaction (`settleSave`)

Before the session encodes for a write, PictureSync gets to finish the picture within the save's budget:

```
async settleSave():
  started = now
  if !doc || !needsDrawing(doc.value) || doc.readOnly: return
  saving += 1
  try:
    await doc.commitNow()                       // scene saved at once inside the old picture
    left = () => budgetMs - (now - started) - (timing.encodeMs + timing.decodeMs + HOST_MS)
    if left() <= 0: return
    await Promise.race([ draw(); draw(), delay(left()) ])   // draw() is a no-op if already current;
                                                            // a second await ensures the newest scene drew
    if held && held.scene === doc.value && left() >= 0:
        { scene, image } = held; held = null
        doc.change({ ...scene, image, stale: false })
        await doc.commitNow()
  finally:
    saving -= 1
    if saving === 0 && held:                    // picture did not fit: send it after the save
        { scene, image } = held; held = null
        apply(scene, image)                     // doc.change(...) → doc becomes dirty → auto-save writes it
```

The save then writes whatever `buffer` is at that moment. Guarantees:

1. **The file's embedded scene is always current** when a save completes, even if the picture had to lag (the scene is embedded in the old picture with `stale:true`).
2. The picture is included in the same save when drawing finishes inside the budget (`800 − elapsed − encodeMs − decodeMs − 100 ms`).
3. A slow picture never makes a save exceed its budget: the save proceeds, the picture is applied afterwards as a new change, the tab shows dirty again and auto-save (or the next Ctrl+S) writes it. A slow render still finishes in the background and is delivered as soon as it completes.
4. A picture that fails to draw is reported once and does not block saving the scene.

`formatLook` note: `Picture in this file` changes `scene.look` + `stale` and calls `schedule()` (§[02](02-architecture.md) §7.3).

## 10. View state

- `keptView` validates `{ scrollX, scrollY, zoom }` as finite numbers with `zoom > 0`; otherwise no view is kept.
- Every canvas `onChange` calls `viewKeeper(appState)`: it compares the normalized `{scrollX, scrollY, zoom: appState.zoom.value}` with the last kept JSON and stores it into the tab's `view` when it moved (edits that leave the view alone store nothing).
- On tab activation the canvas mounts with `initialData.appState` carrying the kept view (and **no** `scrollToContent`); on first open (no kept view) it uses `scrollToContent: true`.
- The view never reaches the document buffer, file, merge, or `base`. It lives for the app run only; session restore after relaunch reopens tabs but starts at fit-content.
- Undo history belongs to a mounted canvas: inactive tabs unmount, so undo history is reset on tab switch (same as Orca unloading an editor frame). Outside replacement also clears history on the mounted canvas.

## 11. Closing, quitting, restoring

- **Close tab** (`Ctrl+W`): dispose picture-sync hook, flush pending commit; if dirty → prompt **Save / Don't save / Cancel** (untitled → Save opens Save As). "Save" failures cancel the close. Clean (including deleted-clean and error) closes immediately.
- **Revert from disk** (command palette: "Revert file from disk"): confirm; re-read and `adoptOutside`; no-op for untitled.
- **Window close / Quit**: Rust intercepts close (`window://close-requested`). Renderer walks dirty docs in tab order; first dirty doc prompts (Save / Don't save / Cancel; "Save all" offered when more than one dirty); Cancel aborts quit; a failed save aborts quit. Then flush `session.json`, `settings.json`, `library.json`; call `window_close_now`.
- **Session restore** on launch (unless `restoreSession` is false): open workspace root; reopen each saved tab (`path` must still exist and be supported; untitled tabs are **not** restored — they were lost on quit after the user chose Don't save; untitled docs never have a path); active tab restored; missing files dropped silently; undecodable restored files open in `error` state. If `session.json` references no workspace, only tabs open.
- **Startup** never auto-saves or dirties restored documents.

## 12. Acceptance scenarios (session level)

| # | Scenario | Expected |
| --- | --- | --- |
| D-01 | Open file, don't edit, `Ctrl+S` | nothing written; disk untouched |
| D-02 | Edit element `b`, flush | one write; JSON contains `a` and `b`; original `source` kept |
| D-03 | Mine changes background `#ffc9c9`; outside adds `agent` and grid 40 (unchanged by me) | merged file: background mine, grid 40, both `a` and `agent` present |
| D-04 | Mine edits `a`→v2 nonce 77 and outside edits `a`→v2 nonce 99 + `b`→v2 | `a` keeps 77 (mine), `b` takes outside; no lost `b`; dirty after merge; save writes both |
| D-05 | Outside change while clean | canvas replaced, viewport unchanged, history cleared, not dirty |
| D-06 | Outside deletes `b`, mine deletes `a`, outside edits `c` | merged keeps only `c@outside`; settings outside except fields mine changed |
| D-07 | PNG dirty + outside change | conflict banner; no merge; Keep mine / Use disk / Save as copy behave per §8 |
| D-08 | SVG dirty + outside change adding `agent` + mine adding `mine` | merged scene has `box`,`dot`,`agent`,`mine`; `image` = outside image; `stale:true`; picture redrawn after idle and saved |
| D-09 | Save while picture slow (render 400 ms, budget 250 ms in test config) | save returns before 300 ms with new scene in old picture; after render finishes, picture applied, doc dirty again, next save writes it |
| D-10 | Save while listing/scene encode is slow (150 ms encode, budget 350 ms) | save writes scene once without picture; picture arrives after save as a second write |
| D-11 | Picture render throws | error toast once; save still writes scene; no retry until scene changes |
| D-12 | Renamed file (JSON → `.excalidraw.svg`) opened in image editor | `stale:true, image:null`; auto draw on attach; save writes SVG with picture |
| D-13 | Look picked (scale 2, background off, dark on) | remembered as lastLook; applies to this file immediately (redraw); survives merge via `look` |
| D-14 | Write returns `changed-on-disk` | nothing overwritten; outside content read; merge or conflict path runs |
| D-15 | Edit then file deleted on disk | banner; auto-save does not recreate; explicit save recreates; clean doc follows outside rename |
| D-16 | External `.excalidraw.md` edit while clean | canvas reloads; Text Elements not rewritten until next flowdraw save |
| D-17 | Untitled doc edited, closed | prompt Save → Save As dialog; cancel keeps tab open |
| D-18 | Quit with 2 dirty docs, cancel on first prompt | app does not quit, no doc closed, session file untouched |
