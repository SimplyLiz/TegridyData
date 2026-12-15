import type { State } from '../claims/state.ts'

export interface AnswerPassage {
  title: string
  headings: string[]
  /** Unveränderter Ausschnitt des Dokumenttexts. */
  text: string
}

export interface Turn {
  question: string
  answer: string
}

/** Bekannter Widerspruch zwischen zwei Stellen. Nummern wie `passage` in `AnswerEvent`. */
export interface ConflictNote {
  /** `entschieden`: vom Nutzer, steht also in keinem Dokument. */
  status: 'offen' | 'aufgelöst' | 'entschieden'
  /** Bei `hasPriority` steht die Aussage mit Vorrang vorn. */
  sides: [ConflictSide, ConflictSide]
  hasPriority: boolean
  /** Passagen, die den Widerspruch auflösen. */
  evidence: number[]
}

export interface ConflictSide {
  passages: number[]
  quoted: string
  state: State
}

export interface AnswerRequest {
  question: string
  history: Turn[]
  passages: AnswerPassage[]
  /**
   * Nur bei bekannten Konflikten zu den gefundenen Passagen. Fehlt das Feld, ist der Prompt derselbe
   * wie ohne Wissensfunktionen; darauf beruht die Messung der Varianten A und B.
   */
  conflicts?: {
    /** Gegenstellen und Belegstellen, die die Suche nicht fand. */
    passages: AnswerPassage[]
    notes: ConflictNote[]
  }
}

/** Reihenfolge, in der Zitate die Passagen zählen: erst die gefundenen, dann die zu den Konflikten. */
export const allPassages = ({ passages, conflicts }: AnswerRequest): AnswerPassage[] => [
  ...passages,
  ...(conflicts?.passages ?? []),
]

/** Positionen beziehen sich auf `allPassages(request)[passage].text`, in UTF-16-Einheiten. */
export type AnswerEvent =
  | { type: 'text'; text: string }
  | { type: 'citation'; passage: number; start: number; end: number; quoted: string }
  | { type: 'segment_end' }
  | { type: 'stop'; reason: 'fertig' | 'abgelehnt' | 'abgeschnitten' }

/** Ein Strom ohne `stop` gilt als abgebrochen. Zitate gehören zum laufenden Segment. */
export interface AnswerModel {
  readonly name: string
  answer(request: AnswerRequest, signal: AbortSignal): AsyncIterable<AnswerEvent>
  /** Macht aus einer Folgefrage eine Suchfrage, die ohne Verlauf verständlich ist. */
  searchQuestion?(question: string, history: Turn[], signal: AbortSignal): Promise<string>
}
