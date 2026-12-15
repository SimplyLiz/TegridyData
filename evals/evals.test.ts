import { describe, expect, it } from 'vitest'
import { loadSplit } from './load.ts'
import type { EvalCase } from './schema.ts'
import { duplicates, TARGETS, validateCase, validateSplit } from './validate.ts'

describe('Testfälle', () => {
  const dev = loadSplit('dev')
  const holdout = loadSplit('holdout')

  it('Entwicklung ist vollständig und gültig', () => {
    expect(validateSplit(dev, TARGETS.dev)).toEqual([])
  })

  it('Holdout ist vollständig und gültig', () => {
    expect(validateSplit(holdout, TARGETS.holdout)).toEqual([])
  })

  it('beide Teile haben keine Familie, kein Dokument und keine Frage gemeinsam', () => {
    const splits = [dev, holdout]
    const families = splits.flatMap((s) => s.families.map((f) => f.family))
    const contents = splits.flatMap((s) => [...new Set(s.documents.values())])
    const questions = splits.flatMap((s) =>
      s.families.flatMap((f) => f.cases.map((c) => c.question)),
    )
    expect(duplicates(families)).toEqual([])
    // Nur Anzahlen vergleichen, damit ein Fehlschlag keine Holdout-Inhalte ausgibt.
    expect(duplicates(contents).length).toBe(0)
    expect(duplicates(questions).length).toBe(0)
  })
})

describe('validateCase', () => {
  const documents = new Map([
    ['x/a.md', 'Der Preis beträgt 54 €. Ende. Ende.'],
    ['x/b.md', 'Der Preis beträgt 62 €.'],
  ])
  const conflict: EvalCase = {
    id: 'x-1',
    category: 'widerspruch',
    question: 'Was kostet es?',
    deselected: [],
    expected: {
      status: 'widerspruch',
      answer: '54 € oder 62 €',
      facts: [['54 €'], ['62 €']],
      forbidden: [],
    },
    evidence: [
      { id: 'a', document: 'x/a.md', quote: 'Der Preis beträgt 54 €.' },
      { id: 'b', document: 'x/b.md', quote: 'Der Preis beträgt 62 €.' },
    ],
    relations: [{ from: 'a', to: 'b', type: 'widerspricht' }],
    note: 'Test',
  }
  const quoteA = (quote: string): EvalCase => ({
    ...conflict,
    evidence: conflict.evidence.map((e) => (e.id === 'a' ? { ...e, quote } : e)),
  })

  it('nimmt einen gültigen Fall an', () => {
    expect(validateCase(conflict, documents)).toEqual([])
  })

  it.each([
    ['Zitat nicht im Dokument', quoteA('Der Preis beträgt 55 €.')],
    ['Zitat nicht eindeutig', quoteA('Ende.')],
    ['Dokument ist abgewählt', { ...conflict, deselected: ['x/a.md'] }],
    [
      'löst-ab ohne Belegstelle',
      { ...conflict, relations: [{ from: 'b', to: 'a', type: 'löst-ab' }] },
    ],
    ['Status und Relation', { ...conflict, relations: [] }],
  ] satisfies [string, EvalCase][])('meldet: %s', (message, broken) => {
    expect(validateCase(broken, documents).join('\n')).toContain(message)
  })
})
