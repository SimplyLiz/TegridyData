/** Abschnittsnummer aus der Frage, als reguläre Ausdrücke für den Text. */
interface SectionNumber {
  /** Nummer am Anfang einer Zeile oder Überschrift, ohne Markdown-Zeichen. */
  start: RegExp
  /** Nummer irgendwo im Text. `null` bei bloßen Zahlen, „13“ allein sagt zu wenig. */
  mention: RegExp | null
}

const PARAGRAPH = /(?:§+\s*|\bparagra(?:f|ph)(?:en)?\s+)(\d+(?:\s?[a-z](?![\p{L}\p{N}]))?)/giu
const DOTTED = /(?<![\p{L}\p{N}.,])\d+(?:\.\d+)+(?![\p{L}\p{N}]|[.,]\d)/gu
const NAMED =
  /(?<!\p{L})(?:nummer|nr\.?|punkt|ziffer|abschnitt|kapitel|artikel|art\.)\s*(\d+)(?![\p{L}\p{N}]|[.,]\d)/giu

/** Danach geht die Nummer nicht weiter: „§ 7“ ist weder „§ 70“ noch „§ 7a“, „4.1“ nicht „4.1.3“. */
const END = '(?![\\p{L}\\p{N}]|[.,]\\d)'

function sectionNumbers(question: string): SectionNumber[] {
  const result: SectionNumber[] = []
  for (const [, found = ''] of question.matchAll(PARAGRAPH)) {
    const number = found.toLowerCase().replace(/(\d)\s?([a-z])/, '$1\\s?$2')
    result.push({
      start: new RegExp(`^§\\s*${number}${END}`, 'iu'),
      mention: new RegExp(`(?:§|paragra(?:f|ph)(?:en)?)\\s*${number}${END}`, 'iu'),
    })
  }
  for (const [found] of question.matchAll(DOTTED)) {
    const number = found.replaceAll('.', '\\.')
    result.push({
      start: new RegExp(`^${number}${END}`, 'u'),
      mention: new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.,])${number}${END}`, 'u'),
    })
  }
  for (const [, number = ''] of question.matchAll(NAMED))
    result.push({ start: new RegExp(`^${number}${END}`, 'u'), mention: null })
  return result
}

/** Zeile eines Inhaltsverzeichnisses: Füllpunkte oder Tabulator, dann die Seitenzahl. */
const CONTENTS_LINE = /(?:\.{3,}|\t)\s*\d+\s*$/
/** So geht ein Satz oder Verweis weiter, keine Überschrift: „§ 7 des …“, „§ 7 Abs. 2“, „13. und …“. */
const CONTINUES = /^[.)]?\s*(?:\p{Ll}|(?:Abs|Absatz|Satz|Nr|Z|Ziffer|lit)(?!\p{L}))/u

/** Nur die erste Zeile eines Absatzes oder eine Überschrift: Umbrochene Sätze beginnen auch mal mit „§ 7“. */
function startsSection(text: string, number: SectionNumber): boolean {
  let afterBlank = true
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const heading = /^#{1,6}\s+/.exec(line)?.[0] ?? ''
    const content = line.slice(heading.length)
    const hit = afterBlank || heading ? number.start.exec(content) : null
    if (hit && !CONTENTS_LINE.test(line) && !CONTINUES.test(content.slice(hit[0].length)))
      return true
    afterBlank = line === ''
  }
  return false
}

/**
 * Ordnet Stichworttreffer nach der Abschnittsnummer in der Frage („§ 7“, „4.1.3“, „Punkt 13“):
 * erst wo der Abschnitt beginnt, dann was laut Überschriftenpfad darin liegt, dann Erwähnungen,
 * dann der Rest. Innerhalb einer Stufe bleibt die Reihenfolge, ohne Nummer auch insgesamt.
 */
export function numberedFirst<T>(
  question: string,
  hits: T[],
  content: (hit: T) => { headings: string[]; text: string },
): T[] {
  const numbers = sectionNumbers(question)
  if (numbers.length === 0) return hits
  const level = (hit: T): number => {
    const { headings, text } = content(hit)
    if (numbers.some((n) => startsSection(text, n))) return 0
    if (numbers.some((n) => headings.some((h) => n.start.test(h)))) return 1
    return numbers.some((n) => n.mention?.test(text)) ? 2 : 3
  }
  return hits
    .map((hit) => ({ hit, level: level(hit) }))
    .sort((a, b) => a.level - b.level)
    .map((entry) => entry.hit)
}
