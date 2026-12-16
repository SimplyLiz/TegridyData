/** Was am Bewerten kein Urteil braucht: Sätze zählen, Zitate nachschlagen, Zahlen vergleichen, rechnen. */

/** Gerade Anführungszeichen aus der Antwort zerbrachen das JSON des Richters, sobald er sie abschrieb. */
export const safeQuotes = (text: string) => text.replaceAll('"', '”')

const MONTHS = [
  ...['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september'],
  ...['oktober', 'november', 'dezember'],
]

/** `Intl.Segmenter` trennt auch nach Abkürzungen und Ordnungszahlen. */
const ABBREVIATION = /(?<!\p{L})(?:\p{L}|ca|bzw|Nr|Abs|Dr|inkl|zzgl|max|min|Std|Tel)\.\s*$/u
const continues = (before: string, after: string) =>
  ABBREVIATION.test(before) ||
  (/\b\d{1,2}\.\s*$/.test(before) &&
    (/^\p{Ll}/u.test(after) || MONTHS.some((m) => after.toLowerCase().startsWith(m))))

const segmenter = new Intl.Segmenter('de', { granularity: 'sentence' })

/** Sätze ohne Leerraum am Rand. Zeilenumbrüche trennen immer. */
export function sentences(text: string): string[] {
  return text.split(/\n+/).flatMap((line) => {
    const parts: string[] = []
    for (const { segment } of segmenter.segment(line)) {
      const last = parts.at(-1)
      if (last !== undefined && continues(last, segment)) parts[parts.length - 1] = last + segment
      else parts.push(segment)
    }
    return parts.map((p) => p.trim()).filter((p) => /[\p{L}\p{N}]/u.test(p))
  })
}

const flat = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/["'„“”‚‘’«»*_`|#]/g, '')
    .replace(/[‐-―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** Auslassungen trennen Teile, jeder Teil muss vorkommen. Kürzeres als acht Zeichen belegt nichts. */
export function containsQuote(sources: string[], quote: string): boolean {
  const parts = quote
    .split(/\[?(?:…|\.{3})\]?/)
    .map((p) => flat(p).replace(/[.,;:]+$/, ''))
    .filter(Boolean)
  return (
    parts.join('').length >= 8 && sources.map(flat).some((s) => parts.every((p) => s.includes(p)))
  )
}

const WORDS = [
  ...['null', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn'],
  ...['elf', 'zwölf'],
]
/** Zahlen einer Stelle in einheitlicher Schreibweise: 1.200,50 wird 1200.5, „zwei“ wird 2. */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>()
  for (const [raw] of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const plain = raw.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.')
    if (/^\d+(\.\d+)?$/.test(plain)) found.add(String(Number(plain)))
    else for (const part of raw.split(/[.,]/)) found.add(String(Number(part)))
  }
  for (const [word] of text.toLowerCase().matchAll(/\p{L}+/gu)) {
    const n = WORDS.findIndex((w) => word === w || (w.length > 3 && word === `${w}e`))
    if (n > 1) found.add(String(n))
    const month = MONTHS.indexOf(word)
    if (month !== -1) found.add(String(month + 1))
  }
  return found
}

/** Ziffern des Satzes, die weder in seinen Zitaten noch in deren Titeln stehen. */
export function numbersWithoutQuote(sentence: string, quotes: string[]): string[] {
  const known = numbersIn(quotes.join('\n'))
  const digits = sentence.match(/\d+(?:[.,]\d+)*/g) ?? []
  return [...new Set(digits)].filter((raw) => [...numbersIn(raw)].some((n) => !known.has(n)))
}

const euro = (n: number) => `${n.toFixed(2).replace('.', ',')} €`

/**
 * Beträge aus Antwort und Sollantwort, die sich nur um einen genannten Prozentsatz unterscheiden. Ob das
 * netto und brutto ist, sagt der Code nicht.
 */
export function arithmeticHints(text: string): string[] {
  const value = (raw: string) => Number(raw.replace(/\.(?=\d{3})/g, '').replace(',', '.'))
  const unique = (pattern: RegExp) => [
    ...new Set([...text.matchAll(pattern)].map((m) => value(m[1] as string))),
  ]
  const amounts = unique(/(\d+(?:\.\d{3})*(?:,\d+)?)\s*(?:€|Euro\b|EUR\b)/g)
  const rates = unique(/(\d+(?:,\d+)?)\s*(?:%|Prozent)/g)
  const hints: string[] = []
  for (const a of amounts) {
    for (const b of amounts) {
      for (const rate of rates) {
        if (a < b && Math.abs(a * (1 + rate / 100) - b) < 0.005) {
          hints.push(`${euro(a)} plus ${String(rate).replace('.', ',')} % sind ${euro(b)}.`)
        } else if (a > b && Math.abs(a * (1 - rate / 100) - b) < 0.005) {
          hints.push(`${euro(a)} minus ${String(rate).replace('.', ',')} % sind ${euro(b)}.`)
        }
      }
    }
  }
  return hints
}
