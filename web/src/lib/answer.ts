import type { AnswerStatus, AnswerView, CitationView } from '../../../src/shared/api.ts'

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
