import type { Embedder } from '../embeddings/embedder.ts'
import type { Log } from '../log.ts'
import type { SearchStatus } from '../shared/api.ts'
import type { SearchablePassage } from '../store/store.ts'
import { askedSections } from './section-numbers.ts'

export interface SearchResult {
  status: SearchStatus
  /** Beste zuerst. Leer bei `leer` und `fehler`. */
  hits: SearchablePassage[]
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new Error(`Dimension ${b.length} statt ${a.length}`)
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number
    const y = b[i] as number
    dot += x * y
    na += x * x
    nb += y * y
  }
  const norm = Math.sqrt(na) * Math.sqrt(nb)
  return norm === 0 ? 0 : dot / norm
}

/** So viele Stichworttreffer kommen hinter die Vektortreffer, wenn sie dort fehlen. */
export const EXTRA_KEYWORD_HITS = 3

/** Absteigend nach Kosinus, Gleichstand löst die ID auf. */
async function byVector(
  embedder: Embedder,
  passages: SearchablePassage[],
  question: string,
): Promise<SearchablePassage[]> {
  const [query] = await embedder.embed([question], 'frage')
  if (!query) throw new Error('Kein Vektor für die Frage')
  return passages
    .map((passage) => ({ passage, score: cosine(query, passage.vector as Float32Array) }))
    .sort((a, b) => b.score - a.score || (a.passage.id < b.passage.id ? -1 : 1))
    .map((hit) => hit.passage)
}

/**
 * Sucht auf einem festen Stand. Die besten k nach Vektor bleiben immer erhalten, Stichworttreffer
 * ergänzen sie nur: Gleichberechtigt gemischt wurde die Suche messbar schlechter (Entscheidung 0002).
 * Ohne Vektoren bestimmen allein die Stichwörter die Reihenfolge. Fragt jemand nach „§ 7“ oder
 * „Nummer 4.1.3“, steht dieser Abschnitt zusätzlich ganz vorn, in der Reihenfolge des Dokuments.
 *
 * Regel 3: `leer` heißt keine Passagen, `fehler` heißt beide Wege ausgefallen, `teilweise` heißt ein
 * Weg ausgefallen oder Vektoren fehlen. `keywords` läuft vor dem ersten await, also auf demselben Stand.
 */
export async function search(
  deps: {
    embedder: Embedder
    keywords: (question: string) => string[]
    textOf: (passage: SearchablePassage) => string
    log: Log
  },
  passages: SearchablePassage[],
  question: string,
  k: number,
): Promise<SearchResult> {
  if (passages.length === 0) return { status: 'leer', hits: [] }
  let complete = true

  let words: SearchablePassage[] | null = null
  try {
    const byId = new Map(passages.map((p) => [p.id, p]))
    words = deps.keywords(question).flatMap((id) => byId.get(id) ?? [])
  } catch (error) {
    deps.log('Stichwortsuche gescheitert', error)
    complete = false
  }

  const embedded = passages.filter((p) => p.vector !== null)
  if (embedded.length < passages.length) complete = false
  let nearest: SearchablePassage[] | null = null
  if (embedded.length > 0) {
    try {
      nearest = (await byVector(deps.embedder, embedded, question)).slice(0, k)
    } catch (error) {
      deps.log('Vektorsuche gescheitert', error)
      complete = false
    }
  }

  if (!words && !nearest) return { status: 'fehler', hits: [] }
  const status = complete ? 'ok' : 'teilweise'
  const asked = askedSections(question, words ?? [], passages, deps.textOf)
  const add = (hits: SearchablePassage[]) => [...new Set([...asked, ...hits])]
  if (!nearest) return { status, hits: add((words ?? []).slice(0, k)) }
  const extra = (words ?? [])
    .filter((p) => !nearest.includes(p) && !asked.includes(p))
    .slice(0, EXTRA_KEYWORD_HITS)
  return { status, hits: add([...nearest, ...extra]) }
}
