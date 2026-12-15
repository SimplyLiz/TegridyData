/** Die Varianten unterscheiden sich nur in den Passagen. Modell, Prompt und Prüfung sind gleich. */
import type { EvalCase } from '../../evals/schema.ts'
import { TOP_K } from '../../src/answer/answers.ts'
import type { AnswerPassage } from '../../src/answer/model.ts'
import { search } from '../../src/search/search.ts'
import type { SearchStatus } from '../../src/shared/api.ts'
import type { Corpus } from './corpus.ts'
import { describeError } from './format.ts'

/** Was das Modell sieht, dazu die Stelle im Dokument. `text` ist dessen Ausschnitt [start, end). */
export interface SourcePassage extends AnswerPassage {
  document: string
  start: number
  end: number
}

export interface Found {
  /** null, wenn die Variante nicht sucht. */
  searchStatus: SearchStatus | null
  passages: SourcePassage[]
  /** Warum ein Suchweg ausfiel. */
  problems: string[]
}

/** Läuft in `corpus.forCase`, die Abwahl des Falls gilt also schon. */
export type Variant = (c: EvalCase, corpus: Corpus) => Promise<Found>

/** Alle aktiven Dokumente vollständig, nach Pfad geordnet. */
const everything: Variant = async (_, corpus) => {
  const snapshot = corpus.snapshot()
  const titles = new Map(snapshot.passages.map((p) => [p.documentTextId, p.title]))
  const passages = [...snapshot.texts]
    .map(([id, text]) => ({
      document: corpus.documentOf(id),
      title: titles.get(id) ?? '',
      headings: [],
      text,
      start: 0,
      end: text.length,
    }))
    .sort((a, b) => (a.document < b.document ? -1 : 1))
  return { searchStatus: null, passages, problems: [] }
}

/** Suche und Passagen wie in `src/answer/answers.ts`. */
function appSearch(withKeywords: boolean): Variant {
  return async (c, corpus) => {
    const snapshot = corpus.snapshot()
    const textOf = (p: { documentTextId: string; start: number; end: number }) =>
      (snapshot.texts.get(p.documentTextId) ?? '').slice(p.start, p.end)
    const problems: string[] = []
    const { status, hits } = await search(
      {
        embedder: corpus.embedder,
        keywords: (text) => (withKeywords ? corpus.store.keywordHits(corpus.notebookId, text) : []),
        textOf,
        log: (message, error) => problems.push(`${message}: ${describeError(error)}`),
      },
      snapshot.passages,
      c.question,
      TOP_K,
    )
    const passages = hits.map((hit) => ({
      document: corpus.documentOf(hit.documentTextId),
      title: hit.title,
      headings: hit.headings,
      text: textOf(hit),
      start: hit.start,
      end: hit.end,
    }))
    return { searchStatus: status, passages, problems }
  }
}

export const VARIANTS: ReadonlyMap<string, Variant> = new Map([
  ['A', everything],
  ['B', appSearch(true)],
  ['B-ohne-stichworte', appSearch(false)],
])
