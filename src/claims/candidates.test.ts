import { expect, test } from 'vitest'
import { MAX_CANDIDATES, MAX_PLACES, selectCandidates, selectPlaces } from './candidates.ts'
import { documentsOf, type TestDocument, testDocument } from './relate-fixture.ts'

const first = (document: TestDocument) => {
  const [claim] = document.claims
  if (!claim) throw new Error('Aussage fehlt')
  return claim
}

const lamp = testDocument('lampe', 'Die Lampe hat 40 Watt.', [
  { quote: '40 Watt', value: '40', unit: 'Watt' },
])

/** Viele Aussagen, die nach Worten besser passen als alles andere. */
const crowd = Array.from({ length: 30 }, (_, i) =>
  testDocument(`masse${String(i).padStart(2, '0')}`, `Lampe Modell ${i}: hell.`, [
    { quote: 'hell', subject: `Lampe ${i}`, value: 'hell' },
  ]),
)

function select(target: TestDocument, others: TestDocument[], options: object = {}) {
  const all = [target, ...others]
  return selectCandidates({
    claims: target.claims,
    stock: all.flatMap((d) => d.claims),
    documents: documentsOf(all),
    ...options,
  }).map((p) => p.candidate.id)
}

test('liefert höchstens die Obergrenze je Aussage und kein Paar doppelt', () => {
  const claims = crowd.flatMap((d) => d.claims)
  const pairs = selectCandidates({ claims, stock: claims, documents: documentsOf(crowd) })
  const keys = pairs.map((p) => [p.claim.id, p.candidate.id].sort().join())
  expect(new Set(keys).size).toBe(keys.length)
  for (const claim of claims) {
    expect(pairs.filter((p) => p.claim === claim).length).toBeLessThanOrEqual(MAX_CANDIDATES)
  }
  expect(pairs.every((p) => p.claim.id !== p.candidate.id)).toBe(true)
})

test('hängt nicht von der Reihenfolge des Bestands ab und lässt bekannte Paare aus', () => {
  const picked = select(lamp, crowd)
  expect(picked).toHaveLength(MAX_CANDIDATES)
  expect(select(lamp, [...crowd].reverse())).toEqual(picked)
  const known = picked.map((id) => ({ a: id, b: 'lampe1' }))
  const next = select(lamp, crowd, { known })
  expect(next).toHaveLength(MAX_CANDIDATES)
  expect(next.filter((id) => picked.includes(id))).toEqual([])
})

const synonym = testDocument('synonym', 'Der Verbrauch der Leuchte liegt bei 60 W.', [
  { quote: '60 W', subject: 'Leuchte', attribute: 'Verbrauch', value: '60', unit: 'W' },
])

test('andere Worte für dasselbe setzen sich über die Ähnlichkeit der Passagen durch', () => {
  const similarity = (a: { documentTextId: string }, b: { documentTextId: string }) =>
    [a, b].some((p) => p.documentTextId === 'synonym') ? 0.9 : 0.2
  expect(select(lamp, [...crowd, synonym], { similarity })).toContain('synonym1')
})

test('andere Worte für dasselbe setzen sich auch über die gleiche Einheit durch', () => {
  const sameUnit = testDocument('einheit', 'Die Leuchte zieht 60 Watt.', [
    { quote: '60 Watt', subject: 'Leuchte', attribute: 'Verbrauch', value: '60', unit: 'watt' },
  ])
  expect(select(lamp, [...crowd, sameUnit])).toContain('einheit1')
})

test('freie Plätze gehen auch an Aussagen ohne gemeinsames Merkmal', () => {
  expect(select(lamp, [synonym])).toEqual(['synonym1'])
})

test('das eigene Dokument verdrängt die anderen nicht, dieselbe Passage zählt nicht', () => {
  const rows = Array.from({ length: 20 }, (_, i) => `## Teil ${i}\n\nLampe ${i} ist hell.`)
  const table = testDocument(
    'tabelle',
    rows.join('\n\n'),
    rows.map((_, i) => ({ quote: `Lampe ${i} ist` })),
  )
  const picked = selectCandidates({
    claims: [first(table)],
    stock: [...table.claims, ...crowd.flatMap((d) => d.claims)],
    documents: documentsOf([table, ...crowd]),
  }).map((p) => p.candidate.documentTextId)
  expect(picked.filter((id) => id === 'tabelle')).toHaveLength(3)
  expect(picked).toHaveLength(MAX_CANDIDATES)

  const twice = testDocument('zwei', 'Lampe A hell, Lampe B dunkel.', [
    { quote: 'Lampe A hell' },
    { quote: 'Lampe B dunkel' },
  ])
  expect(select(twice, [])).toEqual([])
})

test('nicht gestützte Aussagen werden nicht verglichen', () => {
  const wrong = testDocument('falsch', 'Lampe', [{ quote: 'Lampe', supported: 'nein' }])
  expect(select(lamp, [wrong])).toEqual([])
  expect(select(wrong, [lamp])).toEqual([])
})

test('findet die klärende Stelle über Aktenzeichen im Dokumentanfang, Datum oder Titel', () => {
  const a = testDocument('a', 'Werk Nord QX-2000-07\n\nDie Lampe hat 40 Watt.', [
    { quote: '40 Watt' },
  ])
  const b = testDocument('b', 'Die Lampe hat 60 Watt.', [{ quote: '60 Watt' }], {
    title: 'Lichtordnung Halle',
    date: '2000-03-09',
  })
  const noise = Array.from({ length: 40 }, (_, i) =>
    testDocument(`rauschen${i}`, `Die Leistung der Lampe ${i} steht auf dem Schild.`),
  )
  const find = (text: string) => {
    const documents = documentsOf([a, b, ...noise, testDocument('c', text)])
    const places = selectPlaces([first(a), first(b)], documents)
    expect(places.length).toBeLessThanOrEqual(MAX_PLACES)
    return places.some((p) => p.documentTextId === 'c')
  }
  expect(find('QX‑2000‑07 ist nicht mehr anzuwenden.')).toBe(true)
  expect(find('Der Aushang vom 9. März 2000 entfällt.')).toBe(true)
  expect(find('Die Lichtordnung der Halle entfällt.')).toBe(true)
  expect(find('QX-2000-071 ist nicht mehr anzuwenden.')).toBe(false)
})
