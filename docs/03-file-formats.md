# 03 — File Formats (normative)

This document defines exactly what flowdraw accepts and produces on disk. It is a direct port of the Orca plugin's codecs:

- `build/src/excalidraw-scene.js` → `packages/core/src/scene.ts`
- `build/src/obsidian-markdown.js` → `packages/core/src/obsidian-markdown.ts`
- `build/src/excalidraw-image.js` → `packages/core/src/image.ts`
- format dispatch in `build/src/scene-sync.js` (`decodeScene`, `decodeImageScene`, `encodeScene`, `editedScene`, `renamedScene`) → `packages/core/src/codec.ts`

Error strings are part of the contract (they are shown in the error panel); port them verbatim.

## 1. Format registry

| Extension (case-insensitive) | Format id | Content kind | Encoded by flowdraw as |
| --- | --- | --- | --- |
| `.excalidraw`, `.excalidraw.json` | `json` | text (UTF-8) | Excalidraw scene JSON, 2-space indented |
| `.excalidraw.md` | `markdown` | text (UTF-8) | Obsidian Excalidraw note |
| `.excalidraw.svg` | `svg` | text (UTF-8) | SVG picture + scene payload in `<metadata>` |
| `.excalidraw.png` | `png` | bytes | PNG picture + scene payload in first `tEXt` chunk |

Longest matching suffix wins (`a.excalidraw.svg` is `svg`, not `excalidraw`). Files with other extensions are not supported: the Open dialog filters to these patterns, drag-drop of unsupported files shows a toast ("Not an Excalidraw file"), and the tree hides them.

New drawings are always created as `*.excalidraw` from `templates/empty.excalidraw`, with `source` set to `https://flowdraw.app` (D9):

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://flowdraw.app",
  "elements": [],
  "appState": { "gridSize": null, "viewBackgroundColor": "#ffffff" },
  "files": {}
}
```

## 2. Scene model

```ts
export type SceneFormat = 'json' | 'markdown' | 'svg' | 'png'
export type Look = { scale: 1 | 2 | 3; background: boolean; dark: boolean }
export type Decoded =
  | { format: SceneFormat; elements: ExcalidrawElement[]; appState: Record<string, unknown>
      files: Record<string, BinaryFileData>; source?: string
      markdown?: string; compressed?: boolean         // markdown only
      image?: string | Uint8Array | null; stale?: boolean; look?: Look   // svg/png only
    }
  | { format: SceneFormat; error: string }
```

- `SAVED_APP_STATE = ['viewBackgroundColor', 'gridModeEnabled', 'gridSize', 'gridStep']`; `pickSavedAppState(appState)` returns only the keys present among these four.
- **`json` and image formats keep only the saved app state** when decoded (`keepAppState = false`): selection, scroll, zoom, current tool etc. are dropped on load and never serialized. **`markdown` keeps the whole `appState`** (Obsidian notes preserve Extra settings such as the saved zoom inside the embedded JSON), while canvas edits only ever change the four saved keys (see `editedScene`, §4.6).
- `source`: if the file has a string `source`, it is stored in `scene.source` and restored on every encode, so saving from flowdraw never rewrites a file's `source`. If a file has none, the serializer's value (`window.EXCALIDRAW_EXPORT_SOURCE` = `https://flowdraw.app`) is written.

## 3. `json` — `.excalidraw`, `.excalidraw.json`

### 3.1 Decode

`parseExcalidrawScene(text, subject = 'the file')`:

1. `text.trim() === ''` → parse `'{"type":"excalidraw"}'` (an empty file is a blank drawing).
2. `JSON.parse(text)`; on failure → error `"{subject} is not valid JSON ({message})"`.
3. Must be a non-null, non-array object with `type === "excalidraw"`; else → `"{subject} is not an Excalidraw scene (expected \"type\": \"excalidraw\")"`.
4. If `elements` is present it must be an array; else → `'"elements" must be an array'`.
5. Result scene: `elements = data.elements ?? []`, `appState = pickSavedAppState(data.appState)`, `files = data.files ?? {}`, `source = typeof data.source === 'string' ? data.source : undefined`.

### 3.2 Encode

1. `serialize(scene) = serializeAsJSON(getNonDeletedElements(scene.elements), scene.appState, scene.files, 'local')` (Excalidraw's serializer: 2-space JSON with `type`, `version`, `source`, `elements`, `appState`, `files`).
2. Restore `source`: if `scene.source !== undefined`, `JSON.stringify({ ...JSON.parse(json), source }, null, 2)`; else use `serialize` output unchanged.
3. Deleted elements are never written (Excalidraw's serializer filters `isDeleted`).

## 4. `markdown` — `.excalidraw.md` (Obsidian Excalidraw note)

### 4.1 Detection

`decodeScene(text, { markdown })` treats text as a note when **any** of: the caller says the document is an `.excalidraw.md` tab (`markdown: true`; always true for that extension), a drawing block is found, or the text starts with frontmatter containing an `excalidraw-plugin:` key. Otherwise it is `json`.

`hasObsidianFrontmatter(md)`: regex `^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$` (multiline) must match at index 0 and the captured frontmatter must match `/^excalidraw-plugin[ \t]*:/m`.

### 4.2 Drawing block

```
DRAWING = /^( {0,3}##[ \t]+Drawing[ \t]*\r?\n(?:[ \t]*\r?\n)* {0,3}```(compressed-json|json)[ \t]*\r?\n)([\s\S]*?)^ {0,3}```[ \t]*\r?$/m
```

- Group 3 is the fence tag; group 5 is the body. `compressed-json` → `LZString.decompressFromBase64(body.replace(/\s+/g, ''))`; `json` → body verbatim.
- Missing block: if `text.trim() === ''` the note is a blank scene (`compressed: true`); otherwise error **`the Markdown note has no Drawing block`**.
- Empty/undecodable body → error **`the Markdown drawing block is empty or unreadable`** (from `readObsidianDrawing`).
- Decoded JSON goes through §3.1 with `subject = 'the Markdown drawing'` and keeps full `appState`.
- Decode result adds `markdown: <original text>`, `compressed: <tag === 'compressed-json'>`, `format: 'markdown'`.

### 4.3 Encode

1. `serialize(scene)` as in §3.2, then re-inject markdown-only state: parse the serialized JSON and write `JSON.stringify({ ...parsed, appState: scene.appState, ...(scene.source !== undefined && { source: scene.source }) }, null, 2)`. (Excalidraw's serializer drops settings Obsidian relies on, e.g. its saved zoom; and canvas edits must not shrink the note's `appState`.)
2. `writeObsidianDrawing({ markdown, compressed, elements }, json)` produces the new text:
   - **EOL** = `\r\n` if the existing markdown contains `\r\n`, else `\n`. All inserted lines use it.
   - **Body**: compressed → `LZString.compressToBase64(json)` split into chunks of **256 characters**, chunks joined by `EOL + EOL` (blank line between); uncompressed → `json` with `\n` replaced by `EOL`.
   - **Text Elements**: see §4.4.
   - **Existing block**: replace only the old body (between the opening fence and the closing fence) and regenerate the text section before the block; every other byte of the note is preserved (frontmatter, Obsidian banner text, prose, `## Element Links`, `## Embedded Files`, trailing text, closing `%%`).
   - **No block yet** (note being created): emit

     ```
     ---
     
     excalidraw-plugin: parsed
     tags: [excalidraw]
     
     ---
     
     # Excalidraw Data
     
     ## Text Elements
     
     %% 
     ## Drawing
     ```compressed-json
     <body>
     ```
     %%
     <trailing EOL>
     ```

     with EOL as line separators (as implemented: `header = ['---','','excalidraw-plugin: parsed','tags: [excalidraw]','','---','','# Excalidraw Data','','## Text Elements',''].join(eol)`; text entries; `['%%','## Drawing','```compressed-json', body, '```','%%',''].join(eol)`).

### 4.4 `## Text Elements` regeneration

For each **non-deleted** element with `type === 'text'`, in **element array order**, emit a block:

```
<text> ^<id>
```

- `<text>` = `element.originalText ?? element.text`, with `\r\n|\n` replaced by EOL.
- Blocks are separated by a blank line; the section ends with a blank line (or a single EOL when there are no text elements).
- The section starts after the `## Text Elements` heading line.
- **Section end**: the earliest of
  - `SECTION_END = /^ {0,3}##[ \t]+(?:Element Links|Embedded Files|Drawing)[ \t]*\r?$/m` applied to the tail, and
  - `DRAWING_COMMENT = /^%%[ \t]*\r?\n(?:[ \t]*\r?\n)*(?![\s\S])/m` applied to the tail (the `%%` line that immediately precedes `## Drawing`, i.e. the rest of the document is blank after it).
  Only those exact Obsidian headings end the section, so a text element containing a line starting with `## ` or `%%` does not corrupt it.
- **Heading missing** and there is at least one text element: insert before the drawing comment (or at end of document if none), prefixed with `# Excalidraw Data\n\n` only if that heading is absent. No heading and no text elements → note unchanged.

### 4.5 Examples (acceptance)

Input note (excerpt):

```
---
excalidraw-plugin: parsed
tags: [excalidraw]
---
==Switch to Excalidraw view==

# Excalidraw Data

## Text Elements
Test
multiline 🌱 ^text0001

## Element Links
text0001: [[Other note]]

## Embedded Files
file001: [[Images/image.png]]

%%
## Drawing
```compressed-json
<256-char chunks separated by blank lines>
```
%%

This paragraph is not part of the drawing.
```

- Re-encoding the decoded scene (no changes) reproduces everything except the body bytes (body is canonicalized; text section identical).
- Adding text `Fallback` (id `text0003`) and rewriting `text0001.originalText = "First line\n\nLast line"` yields a Text Elements section `Fallback ^text0003`, blank line, `First line`, blank line, `Last line ^text0001`, blank line — deleted text elements are omitted.
- A text element whose content is `Intro\n## Heading\n%%\nOutro` stays intact inside Text Elements across repeated saves.
- CRLF notes remain CRLF-only (`/(?<!\r)\n/` never matches the output).

### 4.6 New element IDs in notes

While the editor's `<html data-document="markdown">` is set, Excalidraw's element-ID generator is the patched 8-character ID:

```
customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 8)
```

so Obsidian **Text Elements** entries (`^id`) and element links can reference them. Existing IDs are never changed. In non-markdown documents IDs stay Excalidraw's default (21-char nanoid with `id` prefix logic). The patch lives in the Excalidraw dist (§[02](02-architecture.md) §7.2) and is verified by a test that runs the patched factory in a VM (port of `obsidian-element-id.test.mjs`).

### 4.7 What notes deliberately do not do

- Do not resolve `![[...]]` image attachments; references are preserved as text. Images added in flowdraw are embedded in the scene `files` like Excalidraw does (they may not render in Obsidian).
- Do not touch any section other than `## Text Elements` and the drawing body — including `## Element Links`, `## Embedded Files`, or arbitrary prose.

## 5. `svg` — `.excalidraw.svg`

### 5.1 Scene payload

Payload object (Excalidraw's `encode`, `pako.deflate`):

```json
{ "version": "1", "encoding": "bstring", "compressed": true, "encoded": "<deflate(sceneJson) as byte string>" }
```

The payload JSON itself is base64-encoded (`btoa(JSON.stringify(payload))`) for embedding. `sceneJson` is the JSON from `encodeScene` (§3.2 with source restored).

Decoding (`decodePayload`) accepts:

- Current: object with `encoding === "bstring"` and string `encoded`; `compressed: true` → `pako.inflate(bytes, { to: 'string' })`; `compressed: false` → UTF-8 decode of the byte string. Any other `encoding` → error `its embedded Excalidraw scene has an unknown encoding (<value>)`.
- Legacy: an object with no `encoded` property and `type === "excalidraw"` is the scene JSON itself.
- Invalid JSON / inflate failure → `its embedded Excalidraw scene is damaged`.

### 5.2 Reading an SVG

1. Must match `/<svg\b[^>]*?(\/?)>/` else error `the file is not an SVG image`.
2. Must contain `<!-- payload-type:application/vnd.excalidraw+json -->` else error `the SVG has no embedded Excalidraw scene (export it from Excalidraw with "Embed scene" on)`.
3. Extract `SVG_PAYLOAD = /<!-- payload-start -->\s*(.+?)\s*<!-- payload-end -->/`; missing → damaged; `atob` failure → damaged.
4. `payload-version`: `<!-- payload-version:(\d+) -->`; default `1`. Version 1 base64 decodes UTF-8 JSON (the string is passed through UTF-8 decoding first); version ≥ 2 base64 decodes the bstring payload JSON directly.
5. Decoded JSON → scene via §3.1 `subject = 'its embedded scene'` (saved app state only), with `image = svg text`, `stale = false`, `format = 'svg'`.

### 5.3 Writing an SVG

`embedSvgScene(svg, sceneJson)`:

- Replacement payload block (single line, no whitespace inside):

  ```
  <!-- payload-type:application/vnd.excalidraw+json --><!-- payload-version:2 --><!-- payload-start -->BASE64<!-- payload-end -->
  ```

- If `SVG_PAYLOAD_SPAN = /<!-- payload-type:application\/vnd\.excalidraw\+json -->[^]*?<!-- payload-end -->/` exists → replace that span.
- Else if `<metadata/>` or `<metadata></metadata>` exists → replace with `<metadata>payload</metadata>`.
- Else insert `<metadata>payload</metadata>` immediately after the opening `<svg …>` tag (self-closing root is converted to `<svg …><metadata>…</metadata></svg>`).
- The rest of the SVG (the picture) is untouched.

Empty file → blank scene, `image = null`, `stale = false`; the first encode uses `BLANK_SVG`:

```
<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20"><!-- svg-source:excalidraw --><metadata></metadata><defs></defs></svg>
```

### 5.4 SVG look detection

`readSvgLook(svg)` from the root `<svg …>` tag attributes:

| Field | Rule |
| --- | --- |
| `scale` | `Number(width) / Number(viewBox.split(/[\s,]+/)[2])`, rounded to 2 decimals; `1` if either is not > 0 |
| `background` | `/<\/defs>\s*<rect x="0" y="0"/.test(svg)` (Excalidraw draws the background as a rect at 0,0 right after `<defs>`) |
| `dark` | root `filter` attribute matches `/^\s*invert\(/` |

## 6. `png` — `.excalidraw.png`

### 6.1 PNG container rules

- Signature `89 50 4E 47 0D 0A 1A 0A`; otherwise `the file is not a PNG image`.
- Chunks `{ name, data }` are read from offset 8: `length:u32be`, 4-byte type, `length` data bytes, `crc:u32be`. Truncation or `at + 12 > bytes.length` → `the PNG image is damaged`; first chunk must be `IHDR` and last read must be `IEND`, else damaged. Reading stops at `IEND`.
- Writing recomputes CRC-32 (IEEE, table `0xEDB88320`) for every chunk and writes signature + chunks. Unknown chunks (e.g. `pHYs`, `gAMA`, `iTXt`) are preserved in order.

### 6.2 Scene chunk

- Keyword: `application/vnd.excalidraw+json`. A `tEXt` chunk matches when `data` up to the first NUL equals the keyword. The text after NUL is the payload JSON (§5.1, same `decodePayload`).
- Decode: first matching `tEXt` chunk; none → `the PNG has no embedded Excalidraw scene (export it from Excalidraw with "Embed scene" on)`.
- Encode `embedPngScene(bytes, sceneJson)`: remove all existing scene `tEXt` chunks, then **insert the new one at index 1, immediately after `IHDR`** (Excalidraw reads only the first `tEXt`). Chunk data = Latin-1 bytes of `application/vnd.excalidraw+json` + `0x00` + JSON of the §5.1 payload (pure ASCII; non-Latin text lives inside the deflated bstring).
- Pixel chunks are untouched, so the PNG's dimensions stay those of the last picture until the picture is redrawn.

### 6.3 Look chunk

- flowdraw writes keyword **`flowdraw-look`** (D8), `tEXt` data `flowdraw-look\0{"scale":1|2|3,"background":bool,"dark":bool}`, inserted **immediately before `IEND`** (after removing prior look chunks). It never disturbs the first-`tEXt` rule, and Excalidraw ignores it.
- Reader accepts `flowdraw-look`, else legacy **`orca-excalidraw-look`**; JSON must have `scale ∈ {1,2,3}` and boolean `background`, `dark`, else treated as absent.
- `readPngSize(bytes)` reads `IHDR` data: `{ width: u32be@0, height: u32be@4 }`.

### 6.4 PNG look detection (when no look chunk and no `scene.look`)

1. `scale`: from the embedded scene, `width / (maxX - minX + 2 * 10)` using the common X bounds of restored non-deleted elements (`10` = Excalidraw's default export padding); snap to the nearest of `[1, 2, 3]`; fallback `1` if the scene can't be read or the ratio isn't finite/positive.
2. `background`: alpha of the top-left pixel (the export padding area) > 0. Read via `createImageBitmap(blob, 0, 0, 1, 1)` + 1×1 canvas (or equivalent), closing the bitmap.
3. `dark`: only if `background`; compare top-left RGB to `viewBackgroundColor` (default `#ffffff`; read from the scene): `dark = (|ΔR| + |ΔG| + |ΔB|) > 96`. A transparent PNG is always read as light.
4. Cache results per PNG byte-identity (WeakMap), as the plugin does.

PNG created by flowdraw itself (via `drawPicture`) always carries `flowdraw-look`, so detection is exact for our own files. Blank PNG (empty file) is a 1×1 transparent RGBA image: `IHDR {1,1,8,6,0,0,0}`, one `IDAT` = deflate of 5 zero bytes, empty `IEND`.

## 7. Format dispatch & rename-to-convert

### 7.1 Decode dispatch (port of `decodeScene` / `decodeImageScene`)

| Editor format | Input | Result |
| --- | --- | --- |
| `json` | text | §3 (`keepAppState=false`) |
| `markdown` | text | §4 |
| `svg` | text | empty/whitespace → blank scene, `image:null, stale:false`; starts with `{` (after whitespace) → parse as **JSON scene**, `image:null, stale:true` (converted on next save); otherwise §5 |
| `png` | bytes | empty → blank scene, `image:null, stale:false`; not starting with PNG signature → if text starts with `{` → JSON scene, `image:null, stale:true`; else if it looks like SVG (`^\s*(<\?xml[^>]*>\s*)?<svg\b`) → read embedded scene + `look = readSvgLook(svg)`, `image:null, stale:true`; else → PNG path (§6) giving `not a PNG image`; PNG → §6 with `image = bytes`, `stale:false` |

Any thrown error becomes `{ format, error: message }`; the editor shows the error panel ([05](05-ux-spec.md) §12) with the document read-only.

### 7.2 Encode dispatch (port of `encodeScene`)

Given `scene` with `serialize`:

1. `serialized = serialize(scene)`.
2. `markdown` → §4.3 (text).
3. Otherwise `json = withExcalidrawSceneSource(serialized, scene.source)`.
4. `svg` → `{ kind:'text', text: embedSvgScene(scene.image ?? BLANK_SVG, json) }`.
5. `png` → `{ kind:'bytes', bytes: embedPngScene(scene.image ?? blankPng(), json) }`.
6. `json` → text `json`.

### 7.3 `editedScene(scene, parts)`

- `markdown`: `{ ...scene, ...parts, appState: { ...scene.appState, ...parts.appState } }` (other appState keys kept).
- otherwise: `{ ...scene, ...parts }`, and for `svg`/`png` additionally `stale: true` (the picture no longer shows the scene until redrawn).

### 7.4 Conversion matrix (in-app Rename, and Save As with a different extension)

When the target extension resolves to a different format than the tab's current format, the document is **converted**: it keeps the decoded scene, is re-encoded in the target format on next save, and becomes dirty (or picture-stale for image targets).

| From → To | Behaviour |
| --- | --- |
| `json` → `svg` | Scene kept. No picture yet → `image:null, stale:true`; PictureSync draws an SVG with `newLook()` (last look picked, else 1×/background/light) and saves. |
| `json` → `png` | Same, PNG picture. |
| `svg` → `png` | Scene kept; `look = readSvgLook(oldSvg)` carried so the PNG is drawn with the same scale/background/dark; `image:null, stale:true`. |
| `png` → `svg` | Scene kept; `look` = noted/derived look of the PNG; `image:null, stale:true`. |
| `svg`/`png`/`json` → `json` | Scene kept; picture (if any) dropped; JSON saved on next save. |
| any → `markdown` | Fresh note skeleton (§4.3) containing the scene (compressed). Pictures are dropped (notes store only the scene). |
| `markdown` → `json`/`svg`/`png` | Scene kept. Note-only data (frontmatter, links, embeds, non-saved appState) is dropped — the Rename/Save As confirmation states this before converting. `svg`/`png` start with no picture → drawn. |
| same format (path change only) | No conversion; tab re-binds to the new path. |

External renames done in the OS file manager are not interpreted as conversions: the watcher reports `removed(old)` + `created(new)`; flowdraw offers to reopen the new file (if the old tab was clean it reloads the new path into the same tab; if dirty, the tab keeps its buffer bound to the old path and a banner offers **Save to…** or **Reopen as new format**).

## 8. Compatibility guarantees

1. **flowdraw → Excalidraw 0.18.1**: every `.excalidraw` JSON opens; every `.excalidraw.svg` / `.excalidraw.png` opens in Excalidraw via "Open" with its scene restored (`embed scene` payload version 2 as Excalidraw writes it).
2. **Excalidraw 0.18.1 → flowdraw**: SVG/PNG exported with *Embed scene* on open with elements, saved settings, and (for SVG) exact look; for PNG the look is detected per §6.4.
3. **flowdraw → Obsidian Excalidraw plugin**: a saved note has valid frontmatter, a readable `compressed-json` (or preserved `json`) block, Up-to-date `## Text Elements` entries referencing `^id`, and 8-char IDs for new elements.
4. **Obsidian → flowdraw**: notes with compressed or plain JSON, extra sections, multiline text, CRLF, and non-ASCII text round-trip without loss outside the drawing body and text section.
5. **flowdraw ↔ Orca plugin 2.7.0**: files round-trip. Orca opens flowdraw PNGs (the scene chunk is the first `tEXt`). Orca-saved PNGs carrying only `orca-excalidraw-look` are read with the exact look. Known limitation: Orca's PNG writer removes only `orca-excalidraw-look` and the scene chunk, so it leaves flowdraw's `flowdraw-look` chunk in place; if a PNG created by flowdraw is later redrawn by Orca with a different look, flowdraw keeps reading the stale `flowdraw-look` value until the user changes it in **Picture in this file** (the picked `scene.look` always wins over the picture).

## 9. Format acceptance cases (minimum)

All rows become automated tests (ports of `obsidian-markdown.test.mjs`, `excalidraw-image.test.mjs`, `scene-sync.test.mjs` plus additions). Fixtures are the plugin's real Excalidraw 0.18.1 exports (`box`, `dot`): `light-2x.excalidraw.svg` (2×, background, light), `dark-transparent.excalidraw.svg` (1×, transparent, dark), `light-2x.excalidraw.png`, `dark-1x.excalidraw.png`, `transparent-1x.excalidraw.png`.

| # | Given | Expect |
| --- | --- | --- |
| F-01 | empty `.excalidraw` | blank scene; no error |
| F-02 | `{"type":"other"}` | error `/not an Excalidraw scene/` |
| F-03 | scene with `source: "https://example.com/app"`; edit & save | saved JSON keeps that `source` |
| F-04 | open a file (any format) and immediately save without changes | file bytes unchanged on disk (opening never dirties; first encode only sets baseline) |
| F-05 | Obsidian note with `compressed-json` block; decode → encode unchanged | all text identical except chunk formatting of the compressed body; decoding again equals original scene |
| F-06 | same with `json` (uncompressed) block | fence tag stays `json`; body only EOL-normalized |
| F-07 | canvas background changed in a `json` note | `appState` keeps Obsidian-specific keys (e.g. saved zoom) while `viewBackgroundColor` updates |
| F-08 | text section regeneration | order = scene order, uses `originalText`, skips deleted, multiline kept |
| F-09 | text starting with `## ` or `%%` | stays inside Text Elements across saves |
| F-10 | note without `## Text Elements` / without `# Excalidraw Data` | section added before drawing comment; data heading added only if absent and entries exist |
| F-11 | compressed output of 100 text elements | chunks of 256 `[A-Za-z0-9+/=]` separated by blank lines; CRLF preserved everywhere |
| F-12 | blank `.excalidraw.md` | blank scene; first save creates skeleton `---\n\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n\n---\n\n# Excalidraw Data\n\n## Text Elements\n\n%%\n## Drawing\n```compressed-json\n…` |
| F-13 | non-empty note without Drawing block, or invalid block body | error `/Drawing block/` or `/unreadable/`; never opens as blank |
| F-14 | new text in note | 8-char `[A-Za-z0-9]{8}` ID in Text Elements; outside notes IDs remain default length 21 |
| F-15 | read SVG/PNG fixtures | element ids `['box','dot']`; SVG look `{2,true,false}` and `{1,false,true}`; PNG size `720×240` for 2× fixture |
| F-16 | re-embed new scene into SVG/PNG fixture | exactly one payload; picture bytes unchanged (SVG bytes outside `<metadata>`, PNG non-`tEXt` chunks identical) |
| F-17 | PNG written by flowdraw | all chunk CRCs valid; first `tEXt` is the scene chunk at index 1; non-Latin text survives round trip; dimensions unchanged |
| F-18 | SVG without `<metadata>`, self-closing `<svg/>`, XML prolog | metadata added, scene readable |
| F-19 | images without scene / not images / damaged payload | readable errors: no embedded scene, not an SVG image, damaged, not a PNG image |
| F-20 | empty `.excalidraw.svg` / `.excalidraw.png` | blank scene; first edit + save produces a valid image with blank placeholder picture |
| F-21 | JSON text in `.excalidraw.svg`; JSON in `.excalidraw.png`; SVG text in `.excalidraw.png` | opens as scene, `image:null, stale:true` (SVG→PNG also takes `look`); picture drawn on idle; next save writes target format; original format readable again |
| F-22 | PNG with `flowdraw-look` `{3,false,true}` | look read exactly; after another format's chunk is inserted before `IEND` / before scene, still readable |
| F-23 | PNG with only legacy `orca-excalidraw-look` `{2,true,true}` | read as that look |
| F-24 | edits to SVG/PNG scene | encoded file embeds new scene at once while picture is still old (`stale:true`); after idle draw picture matches scene; look preserved unless changed via menu |
| F-25 | `editedScene` on PNG/SVG | result `stale:true`; on markdown merges appState instead of replacing |
