import type { Embedder } from '../embeddings/embedder.ts'
import type { Log } from '../log.ts'
import type { SearchStatus } from '../shared/api.ts'
import type { SearchablePassage } from '../store/store.ts'

export interface SearchResult {
  status: SearchStatus
  /** Beste zuerst. Leer bei `leer` und `fehler`. */
  hits: SearchablePassage[]
}

function cosine(a: Float32Array, b: Float32Array): number {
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

/**
 * Exakte Kosinussuche über die Passagen eines festen Stands. Gleichstand löst die ID auf.
 * Regel 3: Ein Ausfall ist `fehler`, ein leerer Bestand `leer`, fehlende Vektoren `teilweise`.
 */
export async function search(
  deps: { embedder: Embedder; log: Log },
  passages: SearchablePassage[],
  question: string,
  k: number,
): Promise<SearchResult> {
  const searchable = passages.filter((p) => p.vector !== null)
  if (searchable.length === 0) return { status: 'leer', hits: [] }
  try {
    const [query] = await deps.embedder.embed([question], 'frage')
    if (!query) throw new Error('Kein Vektor für die Frage')
    const hits = searchable
      .map((passage) => ({ passage, score: cosine(query, passage.vector as Float32Array) }))
      .sort((a, b) => b.score - a.score || (a.passage.id < b.passage.id ? -1 : 1))
      .slice(0, k)
      .map((hit) => hit.passage)
    return { status: searchable.length < passages.length ? 'teilweise' : 'ok', hits }
  } catch (error) {
    deps.log('Suche gescheitert', error)
    return { status: 'fehler', hits: [] }
  }
}
