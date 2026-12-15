import type { Passage } from '../passages/split.ts'

export interface SplitText {
  text: string
  /** Aus `splitPassages`, deckt also jedes Nicht-Leerzeichen ab. */
  passages: Passage[]
}

/** Halboffener Bereich im Text der anderen Fassung. */
export interface TextRange {
  start: number
  end: number
}

interface Word extends TextRange {
  text: string
  path: string
  /** Steht am Anfang eines Absatzes oder Abschnitts. */
  opens: boolean
}

/** Wörter samt Überschriftenpfad. `spans` nennt je Passage ihr erstes und letztes Wort. */
function readWords({ text, passages }: SplitText) {
  const words: Word[] = []
  const spans = passages.map(() => ({ first: -1, last: -1 }))
  const paths = passages.map((p) =>
    JSON.stringify(p.headings.map((h) => h.normalize('NFC').replace(/\s+/g, ' ').trim())),
  )
  let index = 0
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index
    const end = start + match[0].length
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

/**
 * Sucht jede Passage von `current` in `other`, unabhängig von deren Passagengrenzen: dieselben
 * Wörter in derselben Reihenfolge unter demselben Überschriftenpfad. Leerraum, Umbrüche und
 * Unicode-Form zählen wie bei `passageHash` nicht. `null` heißt geändert oder neu.
 *
 * Fehlt direkt neben der Fundstelle etwas im selben Absatz, gilt die Passage als geändert:
 * Ein gestrichenes „Nur für Neukunden:“ ändert auch den Satz dahinter. Ganz gestrichene Absätze
 * zeigt der Aufruf in Gegenrichtung, dort sind sie `null`.
 */
export function matchPassages(current: SplitText, other: SplitText): (TextRange | null)[] {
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

  return spans.map(({ first, last }) => {
    const length = last - first + 1
    for (const at of positions.get(words[first]?.text ?? '') ?? []) {
      let n = 0
      while (n < length && pool[at + n] && same(words[first + n], pool[at + n])) n++
      if (n < length) continue
      if (!cleanEdge(first, at, -1) || !cleanEdge(last + 1, at + length, 0)) continue
      return { start: pool[at]?.start ?? 0, end: pool[at + length - 1]?.end ?? 0 }
    }
    return null
  })
}
