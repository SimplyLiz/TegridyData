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

export interface AnswerRequest {
  question: string
  history: Turn[]
  passages: AnswerPassage[]
}

/** Positionen beziehen sich auf `passages[passage].text`, in UTF-16-Einheiten. */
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
