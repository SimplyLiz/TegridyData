import { expect, test } from 'vitest'
import { testRelation } from './conflict-fixture.ts'
import { mainRelations } from './conflicts.ts'

/** A: Preis 54 €. B1: Preis 62 €, B2: Verbindlichkeit, beide im selben Beschluss. C2: anderes Dokument. */
const claims = new Map(
  Object.entries({ A: 'Höhe', B1: 'höhe ', B2: 'Verbindlichkeit', C2: 'Verbindlichkeit' }).map(
    ([id, attribute]) => [
      id,
      { versionId: `v${id.charAt(0)}`, attribute, supported: 'ja' as 'ja' | 'nein' },
    ],
  ),
)
const keep = (texts: string[], known = claims) =>
  mainRelations(
    texts.map((t) => testRelation(t)),
    known,
  ).map((r) => r.id)

test('Nebenpaare fallen weg, wenn dieselbe Fassung zum selben Merkmal widerspricht', () => {
  expect(keep(['A widerspricht B1', 'A widerspricht B2'])).toEqual(['A widerspricht B1'])
  expect(keep(['B1 löst ab A', 'A löst ab B2'])).toEqual(['B1 löst ab A'])
})

test('ohne Hauptpaar, in anderen Fassungen und bei anderen Arten bleibt alles', () => {
  for (const texts of [
    ['A widerspricht B2'],
    ['A widerspricht B1', 'A widerspricht C2'],
    ['A widerspricht B1', 'A vereinbar B2'],
  ]) {
    expect(keep(texts)).toEqual(texts)
  }
})

test('eine Ablösung bleibt, solange das Hauptpaar nur widerspricht', () => {
  const texts = ['A widerspricht B1', 'B2 löst ab A']
  expect(keep(texts)).toEqual(texts)
})

test('ein widerlegtes Hauptpaar verdrängt nichts', () => {
  const refuted = new Map(claims).set('B1', {
    versionId: 'vB',
    attribute: 'Höhe',
    supported: 'nein',
  })
  const texts = ['A widerspricht B1', 'A widerspricht B2']
  expect(keep(texts, refuted)).toEqual(texts)
})
