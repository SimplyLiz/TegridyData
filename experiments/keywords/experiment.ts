import { DatabaseSync } from 'node:sqlite'
import type { Split } from '../../evals/load.ts'
import { indexText, isStopWord, matchQuery, stem, TOKENIZE } from '../../src/search/keywords.ts'
import { numberedFirst } from '../../src/search/section-numbers.ts'
import {
  type IndexedPassage,
  measureRanking,
  type RankingReport,
} from '../embeddings/experiment.ts'
import { fuse } from './fusion.ts'

export type Order = (caseIndex: number, active: number[]) => number[]

export interface KeywordVariant {
  name: string
  tokenize: string
  index: (text: string) => string
  query: (question: string) => string | null
  /** Abschnittsnummern aus der Frage nach vorn, wie in der App. */
  numbered?: boolean
}

const or = (terms: string[]) =>
  terms.length === 0 ? null : [...new Set(terms)].map((t) => `"${t}"`).join(' OR ')

/** Wörter der Frage ohne Stoppwörter. „KZ-12“ bleibt ein Wort und wird bei FTS5 zur Wortfolge. */
function words(question: string): string[] {
  const found = question.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+(?:[-./,][\p{L}\p{N}]+)*/gu)
  return (found ?? []).filter((w) => !isStopWord(w))
}

const same = (text: string) => text
const raw = (question: string) => or(words(question))
const stemWords = (text: string) =>
  text.normalize('NFKC').replace(/[\p{L}\p{M}]+/gu, (w) => stem(w.toLowerCase()))
/** Unter drei Zeichen findet der Trigramm-Tokenizer nichts. */
const atLeast3 = (list: string[]) => list.filter((w) => [...w].length >= 3)
const trigrams = (w: string) => {
  const chars = [...w.toLowerCase()]
  return chars.slice(2).map((_, i) => chars.slice(i, i + 3).join(''))
}

const TRIGRAM = 'trigram remove_diacritics 1'

export const KEYWORD_VARIANTS: KeywordVariant[] = [
  ...[0, 1, 2].map((d) => ({
    name: `unicode61, remove_diacritics ${d}`,
    tokenize: `unicode61 remove_diacritics ${d}`,
    index: same,
    query: raw,
  })),
  {
    name: 'Stamm',
    tokenize: TOKENIZE,
    index: stemWords,
    query: (q) => or(words(q).map(stemWords)),
  },
  { name: 'Stamm mit Kennungen', tokenize: TOKENIZE, index: indexText, query: matchQuery },
  {
    name: 'Stamm mit Kennungen, Nummer vorn',
    tokenize: TOKENIZE,
    index: indexText,
    query: matchQuery,
    numbered: true,
  },
  {
    name: 'Trigramm, ganze Wörter',
    tokenize: TRIGRAM,
    index: same,
    query: (q) => or(atLeast3(words(q))),
  },
  {
    name: 'Trigramm, einzeln',
    tokenize: TRIGRAM,
    index: same,
    query: (q) => or(words(q).flatMap(trigrams)),
  },
  {
    name: 'Trigramm auf Stämmen',
    tokenize: TRIGRAM,
    index: stemWords,
    query: (q) => or(atLeast3(words(q).map(stemWords))),
  },
]

/** Rangfolge nach bm25, Gleichstand nach Passagen-ID. Nur Treffer, also oft weniger als `active`. */
export function keywordOrder(split: Split, all: IndexedPassage[], variant: KeywordVariant): Order {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE VIRTUAL TABLE p USING fts5(text, tokenize = '${variant.tokenize}')`)
    const insert = db.prepare('INSERT INTO p(rowid, text) VALUES (?, ?)')
    all.forEach((p, i) => {
      insert.run(i + 1, variant.index(p.input))
    })
    // Rowid folgt der Passagen-ID, `indexPassages` liefert sortiert.
    const select = db.prepare('SELECT rowid AS n FROM p WHERE p MATCH ? ORDER BY bm25(p), rowid')
    const orders = split.families
      .flatMap((f) => f.cases)
      .map((c) => {
        const query = variant.query(c.question)
        const hits = query === null ? [] : select.all(query).map((row) => Number(row.n) - 1)
        if (!variant.numbered) return hits
        return numberedFirst(c.question, hits, (i) => all[i] as IndexedPassage)
      })
    return (ci, active) => {
      const allowed = new Set(active)
      return (orders[ci] ?? []).filter((i) => allowed.has(i))
    }
  } finally {
    db.close()
  }
}

export interface Fusion {
  /** Anhang am Namen der Zeile. */
  label: string
  k: number
  /** So viele Plätze jeder Rangfolge gehen in die Mischung ein. */
  depth: number
  /** So oft zählt die Vektorsuche. */
  vectorWeight: number
}

export const PLAIN_RRF: Fusion = {
  label: '',
  k: 60,
  depth: Number.POSITIVE_INFINITY,
  vectorWeight: 1,
}

/** Plausibilitätsprobe, keine Suche nach dem besten Wert. */
export const CHECKS: Fusion[] = [
  { ...PLAIN_RRF, label: ', k=10', k: 10 },
  { ...PLAIN_RRF, label: ', je 20', depth: 20 },
  { ...PLAIN_RRF, label: ', Vektor doppelt', vectorWeight: 2 },
  { ...PLAIN_RRF, label: ', je 20, Vektor doppelt', depth: 20, vectorWeight: 2 },
]

/** Hinter der Mischung folgt der Rest der Vektorsuche, damit jede Passage einen Rang hat. */
export function fusedOrder(
  all: IndexedPassage[],
  vector: Order,
  keyword: Order,
  fusion = PLAIN_RRF,
): Order {
  const indexOf = new Map(all.map((p, i) => [p.id, i]))
  const ids = (list: number[]) => list.map((i) => all[i]?.id as string)
  return (ci, active) => {
    const byVector = ids(vector(ci, active))
    const top = byVector.slice(0, fusion.depth)
    const byKeyword = ids(keyword(ci, active)).slice(0, fusion.depth)
    const rankings = [...Array<string[]>(fusion.vectorWeight).fill(top), byKeyword]
    const fused = fuse(rankings, fusion.k)
    return [...new Set([...fused, ...byVector])].map((id) => indexOf.get(id) as number)
  }
}

export interface Row {
  name: string
  report: RankingReport
}

/** Vektor allein, dann jede Variante allein, dann gemischt. */
export function measureAll(
  split: Split,
  all: IndexedPassage[],
  vector: Order,
  fusions = [PLAIN_RRF],
): Row[] {
  const keywords = KEYWORD_VARIANTS.map((v) => ({ ...v, order: keywordOrder(split, all, v) }))
  const row = (name: string, order: Order) => ({ name, report: measureRanking(split, all, order) })
  return [
    row('Vektor', vector),
    ...keywords.map((v) => row(v.name, v.order)),
    ...fusions.flatMap((f) =>
      keywords.map((v) => row(`Vektor + ${v.name}${f.label}`, fusedOrder(all, vector, v.order, f))),
    ),
  ]
}

/**
 * Zweiseitiger Vorzeichentest über Fälle: In wie vielen Fällen stehen mehr oder weniger Belege
 * unter den ersten k? Fälle statt Belegstellen, weil Belege eines Falls zusammenhängen.
 */
export function compareCases(
  before: RankingReport,
  after: RankingReport,
  k: number,
): { better: number; worse: number; p: number } {
  const found = (r: RankingReport) => {
    const counts = new Map<string, number>()
    for (const e of r.ranks)
      counts.set(e.caseId, (counts.get(e.caseId) ?? 0) + (e.rank <= k ? 1 : 0))
    return counts
  }
  const b = found(before)
  let better = 0
  let worse = 0
  for (const [id, n] of found(after)) {
    if (n > (b.get(id) ?? 0)) better++
    if (n < (b.get(id) ?? 0)) worse++
  }
  const n = better + worse
  let choose = 1
  let sum = 0
  for (let i = 0; i <= Math.min(better, worse); i++) {
    sum += choose
    choose = (choose * (n - i)) / (i + 1)
  }
  return { better, worse, p: Math.min(1, (2 * sum) / 2 ** n) }
}
