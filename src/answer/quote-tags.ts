import type { AnswerEvent, AnswerPassage } from './model.ts'

/** Für Modelle ohne eigene Zitatfunktion: `<zitat nr="2">wörtlicher Text</zitat>`, `nr` ab 1. */
const OPEN = /<zitat nr="(\d{1,4})">/
/** Qwen wiederholt manchmal die Nummer: `</zitat nr="2">`. */
const CLOSE = /<\/zitat[^<>]{0,20}>/
const MAX_OPEN_LENGTH = '<zitat nr="0000">'.length

export type QuoteMatch = 'exakt' | 'angeglichen' | 'andere Passage' | 'ungültig'

export interface LocatedQuote {
  match: QuoteMatch
  start: number
  end: number
  /** Bei einem Treffer immer der Wortlaut der Passage, nie der des Modells. */
  quoted: string
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function invalidQuote(quoted: string): LocatedQuote {
  return { match: 'ungültig', start: -1, end: -1, quoted }
}

/** Toleriert nur andere Leerräume und Anführungszeichen. Jede andere Abweichung ist ungültig. */
export function locateQuote(passage: string, quote: string): LocatedQuote {
  const wanted = quote.trim()
  if (wanted === '') return invalidQuote(wanted)
  const at = passage.indexOf(wanted)
  if (at !== -1) return { match: 'exakt', start: at, end: at + wanted.length, quoted: wanted }
  const pattern = wanted
    .split(/\s+/)
    .map((word) =>
      escapeRegExp(word)
        .replace(/["„“”«»]/g, '["„“”«»]')
        .replace(/['‚‘’]/g, "['‚‘’]"),
    )
    .join('\\s+')
  const found = new RegExp(pattern).exec(passage)
  if (!found) return invalidQuote(wanted)
  const start = found.index
  return { match: 'angeglichen', start, end: start + found[0].length, quoted: found[0] }
}

/** Zerlegt den Textstrom in Text, Zitate und Segmente. Ein Segment endet, wenn nach Zitaten Text folgt. */
export class QuoteTagParser {
  readonly matches: QuoteMatch[] = []
  #passages: AnswerPassage[]
  #buffer = ''
  #quote: number | null = null
  #cited = false

  constructor(passages: AnswerPassage[]) {
    this.#passages = passages
  }

  push(chunk: string): AnswerEvent[] {
    this.#buffer += chunk
    return this.#drain(false)
  }

  /** Ein nicht geschlossenes Zitat am Ende gilt als ungültig, statt still zu verschwinden. */
  end(): AnswerEvent[] {
    const events = this.#drain(true)
    if (this.#quote !== null) events.push(this.#citation(this.#quote, this.#buffer, true))
    if (this.#cited) events.push({ type: 'segment_end' })
    this.#buffer = ''
    this.#quote = null
    this.#cited = false
    return events
  }

  #drain(final: boolean): AnswerEvent[] {
    const events: AnswerEvent[] = []
    while (true) {
      if (this.#quote !== null) {
        const close = CLOSE.exec(this.#buffer)
        if (!close) return events
        events.push(this.#citation(this.#quote, this.#buffer.slice(0, close.index), false))
        this.#buffer = this.#buffer.slice(close.index + close[0].length)
        this.#quote = null
        continue
      }
      const open = OPEN.exec(this.#buffer)
      if (open) {
        this.#text(this.#buffer.slice(0, open.index), events)
        this.#buffer = this.#buffer.slice(open.index + open[0].length)
        this.#quote = Number(open[1])
        continue
      }
      let keep = final ? 0 : this.#possibleTag()
      // Leerraum nach einem Zitat wartet: Folgt noch ein Zitat, gehört es zum selben Segment.
      if (
        !final &&
        this.#cited &&
        this.#buffer.slice(0, this.#buffer.length - keep).trim() === ''
      ) {
        keep = this.#buffer.length
      }
      const cut = this.#buffer.length - keep
      this.#text(this.#buffer.slice(0, cut), events)
      this.#buffer = this.#buffer.slice(cut)
      return events
    }
  }

  /** Länge des Endes, aus dem noch ein öffnendes Tag werden kann. */
  #possibleTag(): number {
    const lt = this.#buffer.lastIndexOf('<')
    if (lt === -1) return 0
    const tail = this.#buffer.slice(lt)
    if (tail.length >= MAX_OPEN_LENGTH) return 0
    return /^<(z(i(t(a(t( (n(r(=("(\d{1,4}"?)?)?)?)?)?)?)?)?)?)?)?$/.test(tail) ? tail.length : 0
  }

  #text(text: string, events: AnswerEvent[]): void {
    if (text === '' || (this.#cited && text.trim() === '')) return
    if (this.#cited) {
      events.push({ type: 'segment_end' })
      this.#cited = false
    }
    events.push({ type: 'text', text })
  }

  #citation(number: number, quote: string, unclosed: boolean): AnswerEvent {
    this.#cited = true
    const { passage, located } = unclosed
      ? { passage: number - 1, located: invalidQuote(quote) }
      : this.#locate(number - 1, quote)
    this.matches.push(located.match)
    const { start, end, quoted } = located
    return { type: 'citation', passage, start, end, quoted }
  }

  /**
   * Nennt das Modell die falsche Nummer, gilt das Zitat nur, wenn es in genau einer anderen Passage steht.
   * Steht es in mehreren, entscheidet das Dokument der genannten Passage: Formulare und Beschlüsse
   * wiederholen Sätze wortgleich, und das Modell verrutscht meist nur innerhalb des Dokuments.
   */
  #locate(named: number, quote: string): { passage: number; located: LocatedQuote } {
    const located = locateQuote(this.#passages[named]?.text ?? '', quote)
    if (located.match !== 'ungültig') return { passage: named, located }
    const found = this.#passages
      .map(({ text, title }, passage) => ({ passage, title, located: locateQuote(text, quote) }))
      .filter((other) => other.located.match !== 'ungültig')
    const sameDocument = found.filter(({ title }) => title === this.#passages[named]?.title)
    const others = found.length > 1 ? sameDocument : found
    const [only] = others
    if (!only || others.length > 1) return { passage: named, located }
    return { passage: only.passage, located: { ...only.located, match: 'andere Passage' } }
  }
}
