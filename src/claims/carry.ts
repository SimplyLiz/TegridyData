/** Was eine neue Fassung unverändert von der vorigen übernimmt. Reine Funktion. */
import { locateQuote } from '../answer/quote-tags.ts'
import { alignPassages, type SplitText, type TextRange } from '../import/match.ts'
import type { Condition } from './extract.ts'

export interface Carried<C> extends TextRange {
  claim: C
}

export interface CarryOver<C> {
  /** Kein Wort geändert, auch nicht in Kopf- und Fußzeilen. Dann gelten auch die Bedingungen weiter. */
  identical: boolean
  /** Unveränderte Passagen der neuen Fassung nach ihrem Beginn, mit den Aussagen an neuer Stelle. */
  passages: Map<number, Carried<C>[]>
  /** Findet eine Stelle der alten Fassung in der neuen. */
  locate(range: TextRange): TextRange | null
}

const inside = (a: TextRange, b: TextRange) => a.start >= b.start && a.end <= b.end
const touches = (a: TextRange, b: TextRange) => a.start < b.end && b.start < a.end
const plain = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()

/** Fasst Zeilen zusammen, zwischen denen nur Leerraum steht: Eine Aussage kann über zwei reichen. */
function joinLines(text: string, lines: readonly TextRange[]): TextRange[] {
  const result: TextRange[] = []
  for (const { start, end } of lines) {
    const last = result.at(-1)
    if (last && text.slice(last.end, start).trim() === '') last.end = end
    else result.push({ start, end })
  }
  return result
}

/**
 * Aussagen aus Kopf- und Fußzeilen wandern nur mit, wenn die neue Fassung dieselbe Stelle dort noch
 * hat. Sonst entfallen sie ohne Eintrag: Fassungsnummer und Datum sind kein Wissen. Steht dort eine
 * Bedingung für das ganze Dokument, fällt ihre Änderung über `sameConditions` auf.
 */
export function carryOver<C extends TextRange>(
  current: SplitText,
  previous: SplitText,
  claims: readonly C[],
): CarryOver<C> {
  const matches = alignPassages(current, previous)
  const ignored = current.ignored ?? []
  const runningBefore = joinLines(previous.text, previous.ignored ?? [])
  /** Ganz in einer Kopf- oder Fußzeile. Reicht eine Stelle nur hinein, zählt sie zum Text. */
  const isRunning = (range: TextRange) => runningBefore.some((r) => inside(range, r))

  /** Dieselbe Stelle in einer Kopf- oder Fußzeile der neuen Fassung. */
  const inRunning = (range: TextRange, within: TextRange): TextRange | null => {
    const quote = previous.text.slice(range.start, range.end)
    const lines = ignored.filter((r) => inside(r, within))
    for (const line of joinLines(current.text, lines)) {
      const found = locateQuote(current.text.slice(line.start, line.end), quote)
      if (found.match === 'ungültig') continue
      return { start: line.start + found.start, end: line.start + found.end }
    }
    return null
  }

  const passages = new Map<number, Carried<C>[]>()
  const used = new Set<C>()
  for (const [i, passage] of current.passages.entries()) {
    const match = matches[i]
    if (!match) continue
    const carried: Carried<C>[] = []
    let complete = true
    for (const claim of claims) {
      const moved = inside(claim, match.range) ? match.locate(claim) : null
      if (moved && inside(moved, passage)) carried.push({ claim, ...moved })
      else if (isRunning(claim)) {
        const line = used.has(claim) ? null : inRunning(claim, passage)
        if (!line) continue
        used.add(claim)
        carried.push({ claim, ...line })
      } else if (touches(claim, match.range)) complete = false
    }
    // Läge eine Aussage über der neuen Passagengrenze, ginge sie sonst still verloren.
    if (complete) passages.set(passage.start, carried)
  }

  const whole = { start: 0, end: current.text.length }
  const running = ({ text, ignored: lines = [] }: SplitText) =>
    lines.map((r) => plain(text.slice(r.start, r.end))).join('\n')
  return {
    identical:
      !matches.includes(null) &&
      !alignPassages(previous, current).includes(null) &&
      running(current) === running(previous),
    passages,
    locate(range) {
      for (const match of matches) {
        const moved = match && inside(range, match.range) ? match.locate(range) : null
        if (moved) return moved
      }
      return isRunning(range) ? inRunning(range, whole) : null
    },
  }
}

/** Gleiche Bedingungen, unabhängig von Stelle, Reihenfolge und Umbruch. */
export function sameConditions(a: readonly Condition[], b: readonly Condition[]): boolean {
  const keys = (list: readonly Condition[]) =>
    JSON.stringify([...new Set(list.map((c) => `${c.kind}: ${plain(c.quote)}`))].sort())
  return keys(a) === keys(b)
}

/** Die Bedingungen der vorigen Fassung an ihrer Stelle im neuen Text. null: eine fehlt dort. */
export function moveConditions(conditions: readonly Condition[], text: string): Condition[] | null {
  const moved = conditions.map((condition) => {
    const { match, start, end, quoted } = locateQuote(text, condition.quote)
    return match === 'ungültig' ? null : { ...condition, start, end, quote: quoted }
  })
  return moved.includes(null) ? null : moved.filter((c) => c !== null)
}
