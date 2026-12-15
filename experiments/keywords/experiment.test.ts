import { describe, expect, it } from 'vitest'
import { loadSplit, type Split } from '../../evals/load.ts'
import { indexPassages, measureRanking, type RankingReport } from '../embeddings/experiment.ts'
import { compareCases, fusedOrder, KEYWORD_VARIANTS, keywordOrder } from './experiment.ts'
import { probeSplit } from './probes.ts'

const split = {
  errors: [],
  documents: new Map([
    ['d.md', '# A\nDie Pumpe läuft.\n\n# B\nDer Filter ist neu.\n\n# C\nNichts.'],
  ]),
  families: [
    {
      documents: [{ path: 'd.md', title: 'T', date: null }],
      cases: [
        {
          id: 'c',
          category: 'fakt',
          question: 'Wo ist der Filter?',
          deselected: [],
          evidence: [
            { id: 'b', document: 'd.md', quote: 'Der Filter' },
            { id: 'c', document: 'd.md', quote: 'Nichts.' },
          ],
        },
      ],
    },
  ],
} as unknown as Split

describe('keywordOrder und fusedOrder', () => {
  it.each(KEYWORD_VARIANTS)('$name findet nur die passende Passage', (variant) => {
    const all = indexPassages(split, 'text')
    const order = keywordOrder(split, all, variant)
    expect(order(0, [0, 1, 2])).toEqual([1])
    expect(order(0, [0, 2])).toEqual([])
    const report = measureRanking(split, all, order)
    expect(report.ranks.map((r) => r.rank)).toEqual([1, Number.POSITIVE_INFINITY])
    expect(report.recall[20]?.found).toBe(1)
    // Vektorreihenfolge 0, 2, 1: Der gemeinsame Treffer rückt nach vorn, alle behalten einen Rang.
    expect(fusedOrder(all, () => [0, 2, 1], order)(0, [0, 1, 2])).toEqual([1, 0, 2])
  })
})

describe('compareCases', () => {
  it('zählt Fälle und rechnet den zweiseitigen Vorzeichentest', () => {
    const report = (ranks: number[]) =>
      ({ ranks: ranks.map((rank, i) => ({ caseId: `c${i}`, rank })) }) as unknown as RankingReport
    expect(compareCases(report([1, 1, 1, 1, 9]), report([9, 9, 9, 9, 9]), 5)).toEqual({
      better: 0,
      worse: 4,
      p: 0.125,
    })
    expect(compareCases(report([1, 9]), report([9, 1]), 5).p).toBe(1)
  })
})

describe('Proben', () => {
  it('jede Stelle steht genau einmal im Dokument', () => {
    const probes = probeSplit(loadSplit('dev'))
    for (const c of probes.families.flatMap((f) => f.cases))
      for (const e of c.evidence)
        expect(probes.documents.get(e.document)?.split(e.quote)).toHaveLength(2)
  })
})
