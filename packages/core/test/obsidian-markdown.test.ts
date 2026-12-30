// Ported from the Orca Excalidraw plugin's build/test/obsidian-markdown.test.mjs (MIT), with the
// session-level case moved to the desktop app's session tests.
import { describe, expect, it } from 'vitest'
import LZString from 'lz-string'
import { decodeScene, editedScene, encodeScene, type Scene } from '../src'

const text = { id: 'text0001', type: 'text', text: 'Rendered text', originalText: 'Test\nmultiline 🌱' }
const deleted = { id: 'text0002', type: 'text', text: 'Deleted text', isDeleted: true }
const image = { id: 'image001', type: 'image', fileId: 'file001' }
const drawing = {
  type: 'excalidraw',
  version: 2,
  source: 'https://example.com/excalidraw',
  elements: [text, image],
  appState: { viewBackgroundColor: '#abcdef', zoom: { value: 0.75 } },
  files: { file001: { dataURL: 'data:image/png;base64,AA==' } }
}
const serialize = ({ elements, appState, files }: any) =>
  JSON.stringify({
    type: 'excalidraw',
    version: 2,
    source: 'local',
    elements,
    appState: { viewBackgroundColor: appState.viewBackgroundColor },
    files
  })
const header = '---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n==Switch to Excalidraw view==\n\n# Excalidraw Data\n\n'
const extras = '## Element Links\ntext0001: [[Other note]]\n\n## Embedded Files\nfile001: [[Images/image.png]]\n\n'
const textSection = '## Text Elements\nTest\nmultiline 🌱 ^text0001\n\n'
const prefix = `${header}${textSection}${extras}%%\n## Drawing\n`
const suffix = '\n```\n%%\n\nThis paragraph is not part of the drawing.\n'
const note = (tag: string, json: string, before = prefix) =>
  `${before}\`\`\`${tag}\n${tag === 'compressed-json' ? LZString.compressToBase64(json) : json}${suffix}`
const stripBody = (markdown: string) => markdown.replace(/(```(?:compressed-json|json)\r?\n)[\s\S]*?(\r?\n```)/, '$1$2')

describe('Obsidian Excalidraw notes (.excalidraw.md)', () => {
  for (const tag of ['json', 'compressed-json']) {
    it(`round-trips an Obsidian ${tag} drawing, preserving the scene and surrounding Markdown`, () => {
      const original = note(tag, JSON.stringify(drawing))
      const decoded = decodeScene(original)
      expect(decoded).toEqual({
        format: 'markdown',
        elements: drawing.elements,
        appState: drawing.appState,
        files: drawing.files,
        source: drawing.source,
        markdown: original,
        compressed: tag === 'compressed-json'
      })
      const saved = encodeScene(decoded as Scene, serialize)
      expect(saved.kind).toBe('text')
      const textOut = (saved as { kind: 'text'; text: string }).text
      expect(stripBody(textOut)).toBe(stripBody(original))
      expect(decodeScene(textOut)).toEqual({ ...(decoded as Scene), markdown: textOut })
    })
  }

  it('changing a canvas setting keeps Obsidian-specific settings', () => {
    const original = decodeScene(note('json', JSON.stringify(drawing))) as Scene
    const edited = editedScene(original, { appState: { viewBackgroundColor: '#fedcba' } })
    const saved = encodeScene(edited, serialize) as { kind: 'text'; text: string }
    expect((decodeScene(saved.text) as Scene).appState).toEqual({ viewBackgroundColor: '#fedcba', zoom: { value: 0.75 } })
  })

  it('saving regenerates text in scene order, with originalText, multiline content, and no deleted text', () => {
    const original = note('json', JSON.stringify(drawing))
    const value = decodeScene(original) as Scene
    const saved = encodeScene(
      {
        ...value,
        elements: [
          { id: 'text0003', type: 'text', text: 'Fallback' } as any,
          deleted as any,
          { ...text, originalText: 'First line\n\nLast line' } as any,
          image as any
        ]
      },
      serialize
    ) as { kind: 'text'; text: string }
    expect(stripBody(saved.text)).toBe(
      stripBody(original).replace(textSection, '## Text Elements\nFallback ^text0003\n\nFirst line\n\nLast line ^text0001\n\n')
    )
  })

  it('a text line starting with "## " or "%%" stays in Text Elements across repeated saves', () => {
    const heading = { ...text, originalText: 'Intro\n## Heading\n%%\nOutro' }
    const section = '## Text Elements\nIntro\n## Heading\n%%\nOutro ^text0001\n\n'
    for (const before of [prefix, `${header}${textSection}%%\n## Drawing\n`]) {
      const original = note('json', JSON.stringify(drawing), before)
      const once = (encodeScene({ ...(decodeScene(original) as Scene), elements: [heading as any, image as any] }, serialize) as any).text as string
      expect(stripBody(once)).toBe(stripBody(original).replace(textSection, section))
      expect((encodeScene(decodeScene(once) as Scene, serialize) as any).text).toBe(once)
    }
  })

  it('adds the text section before the drawing comment without duplicating the data heading', () => {
    const bare = '%%\n## Drawing\n'
    for (const before of ['', header]) {
      const original = note('json', JSON.stringify(drawing), before + bare)
      const saved = (encodeScene(decodeScene(original) as Scene, serialize) as any).text as string
      const expected = `${before || '# Excalidraw Data\n\n'}${textSection}`
      expect(stripBody(saved)).toBe(stripBody(note('json', '', expected + bare)))
    }
  })

  it('compressed output uses 256-character chunks separated by blank CRLF lines', () => {
    const value = decodeScene(note('compressed-json', JSON.stringify(drawing)).replaceAll('\n', '\r\n')) as Scene
    const elements = Array.from({ length: 100 }, (_, index) => ({
      ...text,
      id: `text${index}`,
      originalText: `Line ${index}\nnext`
    }))
    const saved = (encodeScene({ ...value, elements: elements as any }, serialize) as any).text as string
    expect(saved).not.toMatch(/(?<!\r)\n/)
    const body = /```compressed-json\r\n([\s\S]*?)\r\n```/.exec(saved)![1]
    const chunks = body.split('\r\n\r\n')
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.slice(0, -1).every((chunk) => /^[A-Za-z0-9+/=]{256}$/.test(chunk))).toBe(true)
    expect(chunks.at(-1)).toMatch(/^[A-Za-z0-9+/=]{1,256}$/)
    expect((decodeScene(saved) as Scene).elements).toEqual(elements)
  })

  it('a blank Markdown document is a blank scene and encodes as a valid note', () => {
    expect((decodeScene('') as Scene).format).toBe('json')
    const blank = decodeScene('', { markdown: true }) as Scene
    expect(blank.format).toBe('markdown')
    expect(blank.elements).toEqual([])
    const saved = (encodeScene(blank, serialize) as any).text as string
    expect(saved).toMatch(/^---\n\nexcalidraw-plugin: parsed\ntags: \[excalidraw\]\n\n---\n\n# Excalidraw Data\n\n## Text Elements\n\n%%\n## Drawing\n```compressed-json\n/)
    expect((decodeScene(saved) as Scene).elements).toEqual([])
  })

  for (const kind of ['json', 'compressed-json']) {
    it(`reports an unreadable ${kind} body instead of opening a blank drawing`, () => {
      const invalid = `${header}%%\n## Drawing\n\`\`\`${kind}\n${suffix}`
      const value = decodeScene(invalid) as any
      expect(value.format).toBe('markdown')
      expect(value.error).toMatch(/drawing/i)
    })
  }

  it('reports a non-empty note with no Drawing block', () => {
    const value = decodeScene('# Just a note\n\nSome prose.\n', { markdown: true }) as any
    expect(value.error).toMatch(/no Drawing block/)
  })

  it('detects Obsidian frontmatter without an explicit markdown flag', () => {
    const md = `---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n\n# Excalidraw Data\n\n%%\n## Drawing\n\`\`\`json\n${JSON.stringify(drawing)}\n\`\`\`\n%%\n`
    const value = decodeScene(md) as Scene
    expect(value.format).toBe('markdown')
    expect(value.elements.map((e) => e.id)).toEqual(['text0001', 'image001'])
  })
})
