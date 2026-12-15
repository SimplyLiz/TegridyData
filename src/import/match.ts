import type { Passage } from '../passages/split.ts'

export interface SplitText {
  text: string
  /** Aus `splitPassages`, deckt also jedes Nicht-Leerzeichen ab. */
  passages: readonly Passage[]
  /** Laufende Kopf- und Fußzeilen aus `runningLines`, aufsteigend. Sie zählen beim Vergleich nicht. */
  ignored?: readonly TextRange[]
}

/** Halboffener Bereich im Text der anderen Fassung. */
export interface TextRange {
  start: number
  end: number
}

/** Fundstelle einer Passage in der anderen Fassung. */
export interface PassageMatch {
  range: TextRange
  /** Überträgt einen Bereich der Fundstelle in den aktuellen Text. null: nicht genau zu bestimmen. */
  locate(range: TextRange): TextRange | null
}

interface Word extends TextRange {
  text: string
  path: string
  /** Steht am Anfang eines Absatzes oder Abschnitts. */
  opens: boolean
}

/** Wörter samt Überschriftenpfad. `spans` nennt je Passage ihr erstes und letztes Wort. */
function readWords({ text, passages, ignored = [] }: SplitText) {
  const words: Word[] = []
  const spans = passages.map(() => ({ first: -1, last: -1 }))
  const paths = passages.map((p) =>
    JSON.stringify(p.headings.map((h) => h.normalize('NFC').replace(/\s+/g, ' ').trim())),
  )
  let index = 0
  let line = 0
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index
    const end = start + match[0].length
    while ((ignored[line]?.end ?? Infinity) <= start) line++
    if ((ignored[line]?.start ?? Infinity) <= start) continue
    while ((passages[index]?.end ?? Infinity) <= start) index++
    const path = paths[index] ?? ''
    const previous = words.at(-1)
    const opens =
      !previous || previous.path !== path || /\n[^\S\n]*\n/.test(text.slice(previous.end, start))
    // Ein hart geteiltes Wort gehört zu jeder Passage, die es berührt.
    for (let i = index; (passages[i]?.start ?? Infinity) < end; i++) {
      const span = spans[i]
      if (!span) break
      if (span.first === -1) span.first = words.length
      span.last = words.length
    }
    words.push({ start, end, text: match[0].normalize('NFC'), path, opens })
  }
  return { words, spans }
}

const same = (a: Word | undefined, b: Word | undefined) =>
  a?.text === b?.text && a?.path === b?.path

/** Position in `from` als Position in `to`, derselbe Text in anderer Unicode-Form. */
function sameOffset(from: string, to: string, offset: number): number | null {
  if (from === to || offset === 0) return offset
  if (offset === from.length) return to.length
  const prefix = from.slice(0, offset).normalize('NFC')
  for (let i = 1; i < to.length; i++) if (to.slice(0, i).normalize('NFC') === prefix) return i
  return null
}

/**
 * Sucht jede Passage von `current` in `other`, unabhängig von deren Passagengrenzen: dieselben
 * Wörter in derselben Reihenfolge unter demselben Überschriftenpfad. Leerraum, Umbrüche und
 * Unicode-Form zählen wie bei `passageHash` nicht, laufende Kopf- und Fußzeilen auch nicht.
 * `null` heißt geändert oder neu.
 *
 * Fehlt direkt neben der Fundstelle etwas im selben Absatz, gilt die Passage als geändert:
 * Ein gestrichenes „Nur für Neukunden:“ ändert auch den Satz dahinter. Ganz gestrichene Absätze
 * zeigt der Aufruf in Gegenrichtung, dort sind sie `null`.
 */
export function alignPassages(current: SplitText, other: SplitText): (PassageMatch | null)[] {
  const { words, spans } = readWords(current)
  const { words: pool } = readWords(other)
  const positions = new Map<string, number[]>()
  for (const [i, word] of pool.entries()) {
    const list = positions.get(word.text)
    if (list) list.push(i)
    else positions.set(word.text, [i])
  }

  /** Zwischen den Wörtern `i - 1` und `i`: gleiche Nachbarn oder auf beiden Seiten ein Absatz. */
  const cleanEdge = (i: number, j: number, neighbor: -1 | 0) =>
    same(words[i + neighbor], pool[j + neighbor]) ||
    ((words[i]?.opens ?? true) && (pool[j]?.opens ?? true))

  /** Position im Wort `j` der anderen Fassung → Position im Wort `i` der aktuellen. */
  const move = (position: number, j: number, i: number): number | null => {
    const [from, to] = [pool[j], words[i]]
    if (!from || !to) return null
    const offset = sameOffset(
      other.text.slice(from.start, from.end),
      current.text.slice(to.start, to.end),
      position - from.start,
    )
    return offset === null ? null : to.start + offset
  }

  // Steht derselbe Text mehrmals da, bekommt jede Passage möglichst ihre eigene Fundstelle.
  const taken = new Set<number>()
  return spans.map(({ first, last }) => {
    // Besteht nur aus Kopf- und Fußzeilen.
    if (first === -1) return { range: { start: 0, end: 0 }, locate: () => null }
    const length = last - first + 1
    const fits = (at: number) => {
      let n = 0
      while (n < length && pool[at + n] && same(words[first + n], pool[at + n])) n++
      return n === length && cleanEdge(first, at, -1) && cleanEdge(last + 1, at + length, 0)
    }
    const places = positions.get(words[first]?.text ?? '') ?? []
    const at = places.find((p) => !taken.has(p) && fits(p)) ?? places.find(fits)
    if (at !== undefined) {
      taken.add(at)
      const found = pool.slice(at, at + length)
      return {
        range: { start: found[0]?.start ?? 0, end: found.at(-1)?.end ?? 0 },
        locate(range) {
          const from = found.findIndex((w) => w.start <= range.start && range.start < w.end)
          const to = found.findIndex((w) => w.start < range.end && range.end <= w.end)
          if (from === -1 || to === -1) return null
          const start = move(range.start, at + from, first + from)
          const end = move(range.end, at + to, first + to)
          return start === null || end === null ? null : { start, end }
        },
      }
    }
    return null
  })
}

/** Nur die Fundstellen aus `alignPassages`. */
export function matchPassages(current: SplitText, other: SplitText): (TextRange | null)[] {
  return alignPassages(current, other).map((match) => match?.range ?? null)
}
