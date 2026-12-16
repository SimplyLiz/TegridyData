import { expect, test } from 'vitest'
import { isCovered } from './audit.ts'
import { allCases } from './format.ts'
import { loadPack, locate } from './pack.ts'

test('ein Zitat darf nur im Leerraum abweichen und muss eindeutig sein', () => {
  expect(locate('a\nFrist:  30\nTage.', 'Frist: 30 Tage.')).toEqual({ start: 2, end: 18 })
  expect(locate('Frist: 31 Tage.', 'Frist: 30 Tage.')).toBeNull()
  expect(locate('x x', 'x')).toBeNull()
})

test('ein Beleg zählt nur vollständig, auch auf zwei Passagen verteilt', () => {
  const text = 'Wert ist 45 Minuten.'
  const target = { document: 'a', start: 0, end: 20 }
  expect(isCovered(target, [{ document: 'a', start: 0, end: 12 }], text)).toBe(false)
  const both = [
    { document: 'a', start: 0, end: 8 },
    { document: 'a', start: 9, end: 20 },
  ]
  expect(isCovered(target, both, text)).toBe(true)
  expect(isCovered(target, [{ document: 'b', start: 0, end: 20 }], text)).toBe(false)
})

test('Gold erreicht den Fallsatz nicht, alle Belege des Stress Packs sind lesbar', async () => {
  const { split, cases } = await loadPack('stress')
  expect(split.documents.size).toBe(42)
  expect([...split.documents.keys()].some((path) => path.startsWith('03_'))).toBe(false)
  expect(cases.flatMap((c) => c.unreadable)).toEqual([])
  for (const c of allCases(split)) {
    expect([c.evidence, c.relations, c.expected.facts, c.expected.answer]).toEqual([
      [],
      [],
      [],
      '-',
    ])
  }
})
