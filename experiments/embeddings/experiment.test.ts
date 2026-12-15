import { describe, expect, it } from 'vitest'
import type { Split } from '../../evals/load.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import { indexPassages, measureVariant, randomAllInTopK } from './experiment.ts'

/** Wort im Text → fester Vektor. `gamma` liegt zwischen alpha und beta. */
const fake: Embedder = {
  model: 'fake',
  async embed(texts) {
    return texts.map((t) => {
      if (t.includes('alpha')) return Float32Array.of(1, 0)
      if (t.includes('beta')) return Float32Array.of(0, 1)
      return Float32Array.of(1, 1)
    })
  },
}

const DOC = '# S1\nalpha\n\n# S2\nbeta\n\n# S3\ngamma'

function split(cases: object[], extraDocs: Record<string, string> = {}): Split {
  const documents = new Map([['a/d.md', DOC], ...Object.entries(extraDocs)])
  return {
    errors: [],
    documents,
    families: [
      {
        family: 'f',
        description: 'x',
        documents: [...documents.keys()].map((path) => ({ path, title: `T ${path}`, date: null })),
        cases,
      } as never,
    ],
  }
}

const kase = (id: string, question: string, quotes: string[], extra: object = {}) => ({
  id,
  category: 'fakt',
  question,
  deselected: [],
  expected: { status: 'beantwortet', answer: 'x', facts: [], forbidden: [] },
  evidence: quotes.map((quote, i) => ({ id: `e${i}`, document: 'a/d.md', quote })),
  relations: [],
  note: 'x',
  ...extra,
})

describe('measureVariant', () => {
  it('berechnet Ränge, Recall, MRR und Zufallserwartung wie von Hand', async () => {
    const s = split([
      kase('c1', 'alpha?', ['alpha']),
      kase('c2', 'beta?', ['alpha']),
      kase('c3', 'alpha?', []),
      kase('c4', 'alpha?', ['beta\n\n# S3\ngamma']),
    ])
    const r = await measureVariant(s, fake, 'text')
    expect(r.passages).toBe(3)
    expect(r.dimension).toBe(2)
    expect(r.casesWithoutEvidence).toBe(1)
    expect(r.ranks.map((x) => [x.caseId, x.rank, x.bestRank, x.overlapping])).toEqual([
      ['c1', 1, 1, 1],
      ['c2', 3, 3, 1],
      ['c4', 3, 2, 2],
    ])
    expect(r.recall[1]).toMatchObject({ found: 1, total: 3 })
    expect(r.recall[3]).toMatchObject({ found: 3, total: 3 })
    expect(r.allEvidenceCases[1]).toMatchObject({ found: 1, total: 3 })
    expect(r.allEvidenceCases[3]).toMatchObject({ found: 3, total: 3 })
    expect(r.mrr).toBeCloseTo((1 + 1 / 3 + 1 / 2) / 3, 10)
    expect(r.randomRecall[1]).toBeCloseTo(2 / 9, 10)
    expect(r.randomRecall[3]).toBeCloseTo(1, 10)
    expect(r.recallByCategory.fakt?.[1]).toEqual({ found: 1, total: 3 })
    expect(r.over10).toEqual([])
  })

  it('löst Gleichstand nach Passagen-ID und beachtet deselected', async () => {
    const extra = { 'a/e.md': '# E\nalpha zwei' }
    const q = ['alpha']
    const both = await measureVariant(split([kase('c', 'alpha?', q)], extra), fake, 'text')
    // S1 (a/d.md#0000) und E (a/e.md#0000) haben Kosinus 1; d vor e.
    expect(both.ranks[0]?.rank).toBe(1)
    const swapped = split([kase('c', 'alpha?', q)], { 'a/0.md': '# Z\nalpha null' })
    expect((await measureVariant(swapped, fake, 'text')).ranks[0]?.rank).toBe(2)
    const off = split([kase('c', 'alpha?', q, { deselected: ['a/0.md'] })], {
      'a/0.md': '# Z\nalpha null',
    })
    expect((await measureVariant(off, fake, 'text')).ranks[0]?.rank).toBe(1)
  })

  it('wirft bei Zitat, das nicht im Dokument steht', async () => {
    await expect(measureVariant(split([kase('c', 'q', ['fehlt'])]), fake, 'text')).rejects.toThrow()
  })
})

describe('indexPassages', () => {
  it('Variante mit Titel und Pfad', () => {
    const s = split([])
    expect(indexPassages(s, 'text')[0]?.input).toBe('# S1\nalpha')
    expect(indexPassages(s, 'titel+pfad+text')[0]?.input).toBe('T a/d.md > S1\n\n# S1\nalpha')
  })
})

describe('randomAllInTopK', () => {
  it('Hypergeometrisch', () => {
    expect(randomAllInTopK(10, 1, 3)).toBeCloseTo(0.3)
    expect(randomAllInTopK(10, 2, 3)).toBeCloseTo((3 / 10) * (2 / 9))
    expect(randomAllInTopK(10, 4, 3)).toBe(0)
    expect(randomAllInTopK(3, 1, 20)).toBe(1)
  })
})
