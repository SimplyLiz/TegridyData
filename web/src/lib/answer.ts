import type { AnswerStatus, AnswerView, CitationView } from '../../../src/shared/api.ts'
import type { TitleOf } from './title.ts'

/** Name des Antwortmodells, das nur wörtliche Treffer liefert. */
export const VERBATIM_MODEL = 'fundstellen'

export interface NumberedCitation {
  number: number
  citation: CitationView
}

/** Gleiche Stelle, gleiche Nummer, in der Reihenfolge des ersten Auftretens. */
export function numberCitations(answer: AnswerView): {
  list: NumberedCitation[]
  numberOf: (citation: CitationView) => number
} {
  const byPlace = new Map<string, NumberedCitation>()
  for (const segment of answer.segments) {
    for (const citation of segment.citations) {
      const key = placeKey(citation)
      if (!byPlace.has(key)) byPlace.set(key, { number: byPlace.size + 1, citation })
    }
  }
  return {
    list: [...byPlace.values()],
    numberOf: (citation) => byPlace.get(placeKey(citation))?.number ?? 0,
  }
}

function placeKey(citation: CitationView): string {
  // Gelöschte Quellen haben keine Text-ID mehr, dann unterscheidet der Titel.
  return JSON.stringify([
    citation.documentTextId ?? citation.title,
    citation.start,
    citation.end,
    citation.documentTextId ? '' : citation.quoted,
  ])
}

export function inProgress(status: AnswerStatus): boolean {
  return status === 'wird_erzeugt' || status === 'wird_geprueft'
}

/** Leerraum und reine Satzzeichen zwischen Belegen sind keine unbelegte Aussage. */
export function isStatement(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text)
}

export const place = (citation: CitationView, titleOf: TitleOf) =>
  citation.page === null ? titleOf(citation) : `${titleOf(citation)}, Seite ${citation.page}`

/** Zitierter Wortlaut in einer Zeile, ohne Zeichen, die nur der Gliederung dienen. */
export function excerpt({ kind, quoted }: CitationView): string {
  const plain =
    kind === 'md' || kind === 'docx'
      ? quoted
          .replace(/^\s*\|?[\s:|-]*-{3}[\s:|-]*$/gm, ' ')
          .replace(/^\s*(?:#{1,6}|>|[-*+])\s+/gm, '')
          .replace(/\*\*/g, '')
          .replace(/\s*\|\s*/g, ' ')
      : quoted
  return plain.replace(/\s+/g, ' ').trim()
}

/** Antwort zum Einfügen anderswo. Belege und Prüfergebnis gehen mit, sonst wirkt alles belegt. */
export function answerAsText(answer: AnswerView, titleOf: TitleOf): string {
  const { list, numberOf } = numberCitations(answer)
  const text = answer.segments
    .map((segment) => {
      const numbers = [...new Set(segment.citations.map(numberOf))].map((n) => `[${n}]`)
      if (segment.invalidCitation) numbers.push('[Zitat ungültig]')
      if (numbers.length === 0) return segment.text
      // Vor dem Zeilenende und vor dem letzten Strich einer Tabellenzeile.
      const end = /(?:\s*\|)?\s*$/.exec(segment.text)?.index ?? segment.text.length
      return `${segment.text.slice(0, end)} ${numbers.join('')}${segment.text.slice(end)}`
    })
    .join(answer.model === VERBATIM_MODEL ? '\n\n' : '')
    .trim()
  const sources = list.map(
    ({ number, citation }) => `[${number}] ${place(citation, titleOf)}: „${excerpt(citation)}“`,
  )
  return [
    text,
    answer.status === 'unvollstaendig' && 'Diese Antwort ist unvollständig.',
    sources.length > 0 && `Belege:\n${sources.join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
