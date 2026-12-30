// Canvas language resolution, ported from the Orca plugin's editor.jsx `pickLanguage`.
/** The first tag (app locale, OS languages) that Excalidraw has a translation for, else the default. */
export function pickExcalidrawLanguage(
  tags: Array<string | null | undefined>,
  codes: readonly string[],
  defaultCode: string
): string {
  for (const tag of tags.filter((t): t is string => typeof t === 'string' && t !== '')) {
    const exact = codes.find((code) => code.toLowerCase() === tag.toLowerCase())
    const base = tag.split('-')[0].toLowerCase()
    const sameLanguage = codes.find((code) => code.split('-')[0].toLowerCase() === base)
    if (exact ?? sameLanguage) {
      return (exact ?? sameLanguage) as string
    }
  }
  return defaultCode
}
