/** Abschnittsnummer aus der Frage, als reguläre Ausdrücke für den Text. */
interface SectionNumber {
  /** Nummer am Anfang einer Zeile oder Überschrift, ohne Markdown-Zeichen. */
  start: RegExp
  /** Nummer irgendwo im Text. `null` bei bloßen Zahlen, „13“ allein sagt zu wenig. */
  mention: RegExp | null
  /** Anfang eines Abschnitts, mit dem dieser endet: nach 4.1.3 also 4.1.4, 4.2 oder 5. */
  next: RegExp
}

const PARAGRAPH = /(?:§+\s*|\bparagra(?:f|ph)(?:en)?\s+)(\d+(?:\s?[a-z](?![\p{L}\p{N}]))?)/giu
const DOTTED = /(?<![\p{L}\p{N}.,])\d+(?:\.\d+)+(?![\p{L}\p{N}]|[.,]\d)/gu
const NAMED =
  /(?<!\p{L})(?:nummer|nr\.?|punkt|ziffer|abschnitt|kapitel|artikel|art\.)\s*(\d+)(?![\p{L}\p{N}]|[.,]\d)/giu

/** Danach geht die Nummer nicht weiter: „§ 7“ ist weder „§ 70“ noch „§ 7a“, „4.1“ nicht „4.1.3“. */
const END = '(?![\\p{L}\\p{N}]|[.,]\\d)'

function following(number: string): RegExp {
  const parts = number.split('.')
  const ends = parts.map((part, i) => [...parts.slice(0, i), Number(part) + 1].join('\\.'))
  return new RegExp(`^(?:${ends.join('|')})${END}`, 'u')
}

function sectionNumbers(question: string): SectionNumber[] {
  const result: SectionNumber[] = []
  for (const [, found = ''] of question.matchAll(PARAGRAPH)) {
    const number = found.toLowerCase().replace(/(\d)\s?([a-z])/, '$1\\s?$2')
    result.push({
      start: new RegExp(`^§\\s*${number}${END}`, 'iu'),
      mention: new RegExp(`(?:§|paragra(?:f|ph)(?:en)?)\\s*${number}${END}`, 'iu'),
      next: /^§\s*\d+/u,
    })
  }
  for (const [found] of question.matchAll(DOTTED)) {
    const number = found.replaceAll('.', '\\.')
    result.push({
      start: new RegExp(`^${number}${END}`, 'u'),
      mention: new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.,])${number}${END}`, 'u'),
      next: following(found),
    })
  }
  for (const [, number = ''] of question.matchAll(NAMED))
    result.push({
      start: new RegExp(`^${number}${END}`, 'u'),
      mention: null,
      next: following(number),
    })
  return result
}

/** Zeile eines Inhaltsverzeichnisses: Füllpunkte oder Tabulator, dann die Seitenzahl. */
const CONTENTS_LINE = /(?:\.{3,}|\t)\s*\d+\s*$/
/** So geht ein Satz oder Verweis weiter, keine Überschrift: „§ 7 des …“, „§ 7 Abs. 2“, „13. und …“. */
const CONTINUES = /^[.)]?\s*(?:\p{Ll}|(?:Abs|Absatz|Satz|Nr|Z|Ziffer|lit)(?!\p{L}))/u

/** „13 Weitere Regelungen“ ist eine Überschrift, „13 Tage nach Zugang der Kündigung.“ ein Satz. */
const looksLikeTitle = (line: string) => line.length <= 80 && !/[.,;:]$/.test(line)

/**
 * Stelle ab `from`, an der ein Abschnitt mit dieser Nummer beginnt, sonst -1. Zählt nur in der ersten
 * Zeile eines Absatzes oder in einer Überschrift: Umbrochene Sätze beginnen auch mal mit „§ 7“.
 */
function findStart(text: string, number: RegExp, from = 0): number {
  let afterBlank = true
  let pos = 0
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const heading = /^#{1,6}\s+/.exec(line)?.[0] ?? ''
    const content = line.slice(heading.length)
    const hit = pos >= from && (afterBlank || heading) ? number.exec(content)?.[0] : undefined
    if (hit !== undefined && !CONTENTS_LINE.test(line)) {
      const rest = content.slice(hit.length)
      const bare = !heading && /^\d+$/.test(hit) && !/^[.)]/.test(rest)
      if (!CONTINUES.test(rest) && (!bare || looksLikeTitle(line))) return pos
    }
    afterBlank = line === ''
    pos += raw.length + 1
  }
  return -1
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
    if (numbers.some((n) => findStart(text, n.start) !== -1)) return 0
    if (numbers.some((n) => headings.some((h) => n.start.test(h)))) return 1
    return numbers.some((n) => n.mention?.test(text)) ? 2 : 3
  }
  return hits
    .map((hit) => ({ hit, level: level(hit) }))
    .sort((a, b) => a.level - b.level)
    .map((entry) => entry.hit)
}

/** So viele Passagen gehen höchstens als gefragter Abschnitt ans Modell, über alle Dokumente. */
export const MAX_SECTION_PASSAGES = 12
/** Gibt es die Nummer öfter, zählen die Stellen mit den besten Stichworttreffern. */
const MAX_SECTIONS = 3

interface Located {
  documentTextId: string
  start: number
  headings: string[]
}

/**
 * Die Abschnitte, nach deren Nummer gefragt ist, jeweils vom Anfang bis zum nächsten Abschnitt.
 * Mehrere Abschnitte teilen sich die Plätze gleichmäßig: „§ 10“ steht in zwei Verträgen oder im selben
 * Dokument noch einmal im Anhang, und die Suche weiß nicht, welcher gemeint ist.
 */
export function askedSections<T extends Located>(
  question: string,
  ranked: T[],
  passages: T[],
  textOf: (passage: T) => string,
): T[] {
  const sections = sectionNumbers(question)
    .flatMap((number) =>
      ranked
        .filter((first) => findStart(textOf(first), number.start) !== -1)
        .map((first) => ({ number, first })),
    )
    .slice(0, MAX_SECTIONS)
  const limit = Math.floor(MAX_SECTION_PASSAGES / sections.length)

  const result = new Set<T>()
  for (const { number, first } of sections) {
    const rest = passages
      .filter((p) => p.documentTextId === first.documentTextId && p.start >= first.start)
      .sort((a, b) => a.start - b.start)
      .slice(0, limit)
    for (const passage of rest) {
      const text = textOf(passage)
      const from = passage === first ? findStart(text, number.start) + 1 : 0
      const end = findStart(text, number.next, from)
      // Beginnt die Passage schon mit dem nächsten Abschnitt, gehört sie nicht mehr dazu.
      if (end === 0) break
      result.add(passage)
      if (end !== -1) break
    }
  }
  return [...result]
}
