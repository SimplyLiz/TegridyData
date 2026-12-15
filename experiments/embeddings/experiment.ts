import type { Split } from '../../evals/load.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import { type Passage, splitPassages } from '../../src/passages/split.ts'

export const KS = [1, 3, 5, 10, 20] as const
export type Variant = 'text' | 'titel+pfad+text'
export const VARIANTS: Variant[] = ['text', 'titel+pfad+text']

export interface IndexedPassage extends Passage {
  /** `<dokument>#<laufnummer, vierstellig>`; die Sortierung nach ID ist der feste Gleichstand. */
  id: string
  document: string
  text: string
  /** Eingabe für das Modell, je nach Variante. */
  input: string
}

export interface EvidenceRank {
  caseId: string
  evidenceId: string
  category: string
  /** Schlechtester Rang unter den Passagen, die das Zitat überlappen (1 = beste). */
  rank: number
  /** Beste Rang unter diesen Passagen, für MRR. */
  bestRank: number
  overlapping: number
  passages: number
}

export function indexPassages(split: Split, variant: Variant): IndexedPassage[] {
  const titles = new Map<string, string>()
  for (const family of split.families) for (const d of family.documents) titles.set(d.path, d.title)
  const result: IndexedPassage[] = []
  for (const document of [...split.documents.keys()].sort()) {
    const text = split.documents.get(document) ?? ''
    splitPassages(text).forEach((p, i) => {
      const body = text.slice(p.start, p.end)
      const head = [titles.get(document) ?? document, ...p.headings].join(' > ')
      result.push({
        ...p,
        id: `${document}#${String(i).padStart(4, '0')}`,
        document,
        text: body,
        input: variant === 'text' ? body : `${head}\n\n${body}`,
      })
    })
  }
  return result
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/** Absteigend nach Kosinus, Gleichstand fest nach Passagen-ID. Gibt Indizes in `passages` zurück. */
export function rankPassages(
  question: Float32Array,
  vectors: Float32Array[],
  passages: IndexedPassage[],
): number[] {
  const scores = vectors.map((v) => cosine(question, v))
  return passages
    .map((_, i) => i)
    .sort((a, b) => {
      const d = (scores[b] ?? 0) - (scores[a] ?? 0)
      if (d !== 0) return d
      const ia = passages[a]?.id ?? ''
      const ib = passages[b]?.id ?? ''
      return ia < ib ? -1 : ia > ib ? 1 : 0
    })
}

/** Wahrscheinlichkeit, dass bei Zufallsreihenfolge alle m Passagen unter den ersten k von n liegen. */
export function randomAllInTopK(n: number, m: number, k: number): number {
  if (m > k || m > n) return 0
  let p = 1
  for (let i = 0; i < m; i++) p *= (Math.min(k, n) - i) / (n - i)
  return p
}

export interface RankingReport {
  passages: number
  cases: number
  casesWithoutEvidence: number
  evidence: number
  recall: Record<string, { found: number; total: number; recall: number }>
  allEvidenceCases: Record<string, { found: number; total: number; share: number }>
  randomRecall: Record<string, number>
  mrr: number
  recallByCategory: Record<string, Record<string, { found: number; total: number }>>
  ranks: EvidenceRank[]
  over10: { caseId: string; evidenceId: string; rank: number }[]
}

export interface VariantReport extends RankingReport {
  variant: Variant
  dimension: number
  seconds: number
}

/**
 * Misst eine beliebige Rangfolge. `order` bekommt die Nummer des Falls und die Indizes der
 * aktiven Passagen und gibt davon die gefundenen zurück, beste zuerst. Nicht gefunden = Rang ∞.
 */
export function measureRanking(
  split: Split,
  all: IndexedPassage[],
  order: (caseIndex: number, active: number[]) => number[],
): RankingReport {
  const cases = split.families.flatMap((f) => f.cases)
  const ranks: EvidenceRank[] = []
  const reciprocal: number[] = []
  let casesWithoutEvidence = 0

  cases.forEach((c, ci) => {
    if (c.evidence.length === 0) {
      casesWithoutEvidence++
      return
    }
    const active = all
      .map((_, i) => i)
      .filter((i) => !c.deselected.includes(all[i]?.document ?? ''))
    const rankOf = new Map<number, number>() // Index in `all` → Rang
    for (const [r, i] of order(ci, active).entries()) rankOf.set(i, r + 1)

    let best = Number.POSITIVE_INFINITY
    for (const e of c.evidence) {
      const text = split.documents.get(e.document) ?? ''
      const start = text.indexOf(e.quote)
      if (start === -1) throw new Error(`${c.id}/${e.id}: Zitat nicht im Dokument`)
      const end = start + e.quote.length
      const hits = active.filter((i) => {
        const p = all[i] as IndexedPassage
        return p.document === e.document && p.start < end && p.end > start
      })
      if (hits.length === 0) throw new Error(`${c.id}/${e.id}: keine Passage überlappt das Zitat`)
      const hitRanks = hits.map((i) => rankOf.get(i) ?? Number.POSITIVE_INFINITY)
      best = Math.min(best, ...hitRanks)
      ranks.push({
        caseId: c.id,
        evidenceId: e.id,
        category: c.category,
        rank: Math.max(...hitRanks),
        bestRank: Math.min(...hitRanks),
        overlapping: hits.length,
        passages: active.length,
      })
    }
    reciprocal.push(1 / best)
  })

  const recall: VariantReport['recall'] = {}
  const allEvidenceCases: VariantReport['allEvidenceCases'] = {}
  const randomRecall: VariantReport['randomRecall'] = {}
  const recallByCategory: VariantReport['recallByCategory'] = {}
  const caseIds = [...new Set(ranks.map((r) => r.caseId))]
  for (const k of KS) {
    const found = ranks.filter((r) => r.rank <= k).length
    recall[k] = { found, total: ranks.length, recall: found / ranks.length }
    const complete = caseIds.filter((id) =>
      ranks.filter((r) => r.caseId === id).every((r) => r.rank <= k),
    ).length
    allEvidenceCases[k] = {
      found: complete,
      total: caseIds.length,
      share: complete / caseIds.length,
    }
    randomRecall[k] =
      ranks.reduce((sum, r) => sum + randomAllInTopK(r.passages, r.overlapping, k), 0) /
      ranks.length
    for (const r of ranks) {
      const byK = recallByCategory[r.category] ?? {}
      recallByCategory[r.category] = byK
      const cell = byK[k] ?? { found: 0, total: 0 }
      byK[k] = cell
      cell.total++
      if (r.rank <= k) cell.found++
    }
  }

  return {
    passages: all.length,
    cases: cases.length,
    casesWithoutEvidence,
    evidence: ranks.length,
    recall,
    allEvidenceCases,
    randomRecall,
    mrr: reciprocal.reduce((a, b) => a + b, 0) / reciprocal.length,
    recallByCategory,
    ranks,
    over10: ranks
      .filter((r) => r.rank > 10)
      .map((r) => ({ caseId: r.caseId, evidenceId: r.evidenceId, rank: r.rank })),
  }
}

/** Rangfolge der Vektorsuche für `measureRanking`. */
export async function vectorOrder(
  split: Split,
  embedder: Embedder,
  all: IndexedPassage[],
): Promise<{ order: (caseIndex: number, active: number[]) => number[]; dimension: number }> {
  const vectors = await embedder.embed(
    all.map((p) => p.input),
    'passage',
  )
  const questions = await embedder.embed(
    split.families.flatMap((f) => f.cases).map((c) => c.question),
    'frage',
  )
  return {
    dimension: vectors[0]?.length ?? 0,
    order: (ci, active) =>
      rankPassages(
        questions[ci] as Float32Array,
        active.map((i) => vectors[i] as Float32Array),
        active.map((i) => all[i] as IndexedPassage),
      ).map((pos) => active[pos] as number),
  }
}

export async function measureVariant(
  split: Split,
  embedder: Embedder,
  variant: Variant,
): Promise<VariantReport> {
  const started = performance.now()
  const all = indexPassages(split, variant)
  const { order, dimension } = await vectorOrder(split, embedder, all)
  return {
    variant,
    dimension,
    ...measureRanking(split, all, order),
    seconds: (performance.now() - started) / 1000,
  }
}
