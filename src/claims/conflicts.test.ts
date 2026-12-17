import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { testRelation as rel, testClaim, testStock } from './conflict-fixture.ts'
import { conflictId, findConflicts } from './conflicts.ts'
import {
  type Claim,
  computeStates,
  type Decision,
  type Relation,
  type StateInput,
} from './state.ts'

const conflicts = (stock: StateInput) => findConflicts(stock, computeStates(stock))
const short = (stock: StateInput) =>
  conflicts(stock).map((c) => [c.claimIds.join(' '), c.status, c.preferredId])

const prefer = (preferredId: string, otherId: string, known: string[] = []): Decision => ({
  id: `${preferredId} vor ${otherId}`,
  revoked: false,
  knownRelationIds: known,
  kind: 'vorrang',
  preferredId,
  otherId,
})
const dismiss = (a: string, b: string, known: string[] = []): Decision => ({
  id: `${a}/${b} verworfen`,
  revoked: false,
  knownRelationIds: known,
  kind: 'verworfen',
  claimIds: [a, b],
})

describe('Klärung durch ein drittes Dokument', () => {
  const clash = rel('B widerspricht A')

  it.each([
    ['löst ab', rel('B löst ab A', 'vC'), 'B'],
    ['löst teilweise ab', rel('B löst teilweise ab A', 'vC'), 'B'],
    ['vereinbar', rel('A vereinbar B', 'vC'), null],
  ])('%s: offen, aufgelöst, abgewählt wieder offen, gewählt wieder aufgelöst', (_, by, winner) => {
    const open = [['A B', 'offen', null]]
    const resolved = [['A B', 'aufgelöst', winner]]
    expect(short(testStock(['A', 'B'], [clash]))).toEqual(open)
    const stock = (off: string[]) => testStock(['A', 'B', 'C'], [clash, by], { off })
    expect(short(stock([]))).toEqual(resolved)
    expect(short(stock(['vC']))).toEqual(open)
    expect(short(stock([]))).toEqual(resolved)
    expect(conflicts(stock([]))[0]?.resolvedBy).toEqual([by.id])
    expect(conflicts(stock([]))[0]?.id).toBe(conflicts(stock(['vC']))[0]?.id)
  })

  it('löst die neue Aussage selbst eine Seite ab, ist der alte Konflikt aufgelöst und bleibt einer', () => {
    const relations = [clash, rel('C löst ab A'), rel('C gleich B')]
    const list = conflicts(testStock(['A', 'B', 'C'], relations))
    expect(list).toMatchObject([
      { claimIds: ['A', 'B'], status: 'aufgelöst', preferredId: 'B', resolvedBy: ['C löst ab A'] },
    ])
    expect(list).toHaveLength(1)
    expect(list[0]?.relationIds).toContain('C löst ab A')
    expect(short(testStock(['A', 'B', 'C'], relations, { off: ['vC'] }))).toEqual([
      ['A B', 'offen', null],
    ])
  })

  it('löst die neue Aussage beide Seiten ab, stehen nur noch die Konflikte mit ihr da', () => {
    const relations = [clash, rel('C löst ab A'), rel('C löst ab B')]
    expect(short(testStock(['A', 'B', 'C'], relations))).toEqual([
      ['A C', 'aufgelöst', 'C'],
      ['B C', 'aufgelöst', 'C'],
    ])
  })

  it('bleibt offen, wenn sich zwei Klarstellungen widersprechen', () => {
    const relations = [clash, rel('A löst ab B', 'vC'), rel('B löst ab A', 'vD')]
    expect(short(testStock(['A', 'B', 'C', 'D'], relations))).toEqual([['A B', 'offen', null]])
  })
})

describe('kein Konflikt', () => {
  it('sind Werte mit verschiedenem Zeitraum oder Geltungsbereich', () => {
    // So ordnet der Paarvergleich sie ein: Die Belegstellen sind die Angaben in beiden Aussagen.
    expect(short(testStock(['A', 'B'], [rel('A vereinbar B', 'vA', 'vB')]))).toEqual([])
    expect(short(testStock(['A', 'B'], [rel('A vereinbar B', 'vB')]))).toEqual([])
    expect(short(testStock(['A', 'B'], [rel('A ohne Bezug B')]))).toEqual([])
  })

  it('ist ein Widerspruch zu einem abgewählten, nicht gestützten oder nur vorgeschlagenen Wert', () => {
    const clash = [rel('A widerspricht B')]
    expect(short(testStock(['A', 'B'], clash, { off: ['vA'] }))).toEqual([])
    const b = (over: Partial<Claim>) => testStock(['A', testClaim('B', over)], clash)
    expect(short(b({ supported: 'nein' }))).toEqual([])
    expect(short(b({ modality: 'vorgeschlagen' }))).toEqual([])
  })

  it('wird auch durch einen Beleg nicht zum aufgelösten, wenn eine Seite nie galt', () => {
    const stock = (relations: Relation[]) =>
      testStock(['A', testClaim('B', { modality: 'abgelehnt' }), 'C'], relations)
    expect(short(stock([rel('A vereinbar B', 'vC')]))).toEqual([])
    expect(short(stock([rel('A widerspricht B'), rel('A vereinbar B', 'vC')]))).toEqual([])
  })

  it('ist Verträgliches zu verschiedenen Merkmalen, auch mit Beleg aus einem dritten Dokument', () => {
    // Novara: „regelt ausschließlich den Standardpreis“ und „beide betreffen denselben Standardpreis“.
    const stock = testStock(['A', 'B', 'C'], [rel('A vereinbar B', 'vC')])
    const topics = (b: string) =>
      new Map([
        ['A', { attribute: 'Gegenstand des Beschlusses' }],
        ['B', { attribute: b }],
      ])
    expect(findConflicts(stock, computeStates(stock), topics('Gegenstand'))).toEqual([])
    expect(
      findConflicts(stock, computeStates(stock), topics(' gegenstand des beschlusses')),
    ).toMatchObject([{ claimIds: ['A', 'B'], status: 'aufgelöst' }])
  })

  it('wird Verträgliches zu verschiedenen Merkmalen nicht zum Konflikt, wenn sein Beleg wegfällt', () => {
    // Novara: Dokument 08 abgewählt, „54 €“ stand plötzlich gegen „Geschäftsjahr 2027“.
    const claims = [
      testClaim('A', { attribute: 'Preis' }),
      testClaim('B', { attribute: 'Geschäftsjahr' }),
      'C',
    ]
    const stock = testStock(claims, [rel('A vereinbar B', 'vC')], { off: ['vC'] })
    expect(short(stock)).toEqual([])
    expect(computeStates(stock).claims.get('A')?.state).not.toBe('umstritten')
    const same = [
      testClaim('A', { attribute: 'Preis' }),
      testClaim('B', { attribute: ' preis' }),
      'C',
    ]
    expect(short(testStock(same, [rel('A vereinbar B', 'vC')], { off: ['vC'] }))).toEqual([
      ['A B', 'offen', null],
    ])
  })
})

describe('zu klären und entschieden', () => {
  it('ein bloßer Hinweis ist zu klären und fällt weg, wenn eine Seite überholt ist', () => {
    expect(short(testStock(['A', 'B'], [rel('A unklar B')]))).toEqual([['A B', 'zu klären', null]])
    const relations = [rel('A unklar B'), rel('C löst ab A')]
    expect(short(testStock(['A', 'B', 'C'], relations))).toEqual([['A C', 'aufgelöst', 'C']])
  })

  it('eine Entscheidung gilt bis zum Widerruf, zwei gegensätzliche heben sich auf', () => {
    const run = (...decisions: Decision[]) =>
      short(testStock(['A', 'B'], [rel('A widerspricht B')], { decisions }))
    expect(run(prefer('B', 'A'))).toEqual([['A B', 'entschieden', 'B']])
    expect(run(dismiss('A', 'B'))).toEqual([['A B', 'entschieden', null]])
    expect(run({ ...prefer('B', 'A'), revoked: true })).toEqual([['A B', 'offen', null]])
    expect(run(prefer('B', 'A'), prefer('A', 'B'))).toEqual([['A B', 'offen', null]])
  })
})

describe('Konflikte zu einer Entscheidung mit neuer Relation', () => {
  /** So findet der Aufrufer die Kandidaten: alle Konflikte mit einer der neuen Relationen. */
  function affected(stock: StateInput, decisionId: string) {
    const result = computeStates(stock)
    const news = result.reviews.get(decisionId)?.relationIds ?? []
    return findConflicts(stock, result)
      .filter((c) => c.relationIds.some((id) => news.includes(id)))
      .map((c) => [c.claimIds.join(' '), c.status])
  }
  const clash = rel('A widerspricht B')

  it('enthalten auch den schon aufgelösten: C löst die bevorzugte Aussage ab', () => {
    const decision = prefer('B', 'A', [clash.id])
    const stock = testStock(['A', 'B', 'C'], [clash, rel('C löst ab B')], { decisions: [decision] })
    expect(affected(stock, decision.id)).toEqual([
      ['A B', 'entschieden'],
      ['B C', 'aufgelöst'],
    ])
  })

  it('enthalten den entschiedenen, wenn ein Dokument ihn jetzt selbst auflöst', () => {
    const relations = [clash, rel('A löst ab B', 'vC')]
    for (const decision of [prefer('B', 'A', [clash.id]), dismiss('A', 'B', [clash.id])]) {
      const stock = testStock(['A', 'B', 'C'], relations, { decisions: [decision] })
      expect(affected(stock, decision.id)).toEqual([['A B', 'entschieden']])
    }
  })
})

describe('für beliebige Bestände', () => {
  const ids = ['A', 'B', 'C', 'D']
  const versions = ids.map((id) => `v${id}`)
  const pair = fc.uniqueArray(fc.constantFrom(...ids), { minLength: 2, maxLength: 2 })
  const relation = fc
    .record({
      pair,
      kind: fc.constantFrom(
        'löst ab',
        'löst teilweise ab',
        'widerspricht',
        'vereinbar',
        'unklar',
        'gleich',
      ),
      evidence: fc.subarray(versions, { minLength: 1, maxLength: 2 }),
    })
    .map(({ pair: [a, b], kind, evidence }) => rel(`${a} ${kind} ${b}`, ...evidence))
  const decision = fc
    .record({ pair, dismissed: fc.boolean() })
    .map(({ pair: [a = '', b = ''], dismissed }) => (dismissed ? dismiss(a, b) : prefer(a, b)))
  const claims = fc.tuple(
    ...ids.map((id) =>
      fc.constantFrom(
        testClaim(id),
        testClaim(id),
        testClaim(id, { modality: 'vorgeschlagen' }),
        testClaim(id, { supported: 'nein' }),
      ),
    ),
  )
  const stock = fc
    .record({
      claims,
      relations: fc.uniqueArray(relation, { maxLength: 7, selector: (r) => r.id }),
      decisions: fc.uniqueArray(decision, { maxLength: 2, selector: (d) => d.id }),
      off: fc.subarray(versions, { maxLength: 2 }),
    })
    .map(({ claims: list, relations, decisions, off }) =>
      testStock(list, relations, { decisions, off }),
    )

  it('passt die Liste zum Zustand, ist eindeutig und unabhängig von der Reihenfolge', () => {
    fc.assert(
      fc.property(stock, (input) => {
        const list = conflicts(input)
        const { claims: states } = computeStates(input)
        expect(new Set(list.map((c) => c.id)).size).toBe(list.length)
        const open = new Set(list.filter((c) => c.status === 'offen').flatMap((c) => c.claimIds))
        for (const { id, versionId, supported } of input.claims) {
          if (!input.activeVersionIds.has(versionId) || supported === 'nein') continue
          if (states.get(id)?.state === 'umstritten') expect(open.has(id)).toBe(true)
        }
        const reversed = { ...input, relations: [...input.relations].reverse() }
        expect(conflicts(reversed)).toEqual(list)
      }),
      { numRuns: 2000 },
    )
  })

  it('steht jede neue Relation einer Entscheidung zwischen ausgewählten Aussagen in der Liste', () => {
    fc.assert(
      fc.property(stock, (input) => {
        const result = computeStates(input)
        const listed = new Set(findConflicts(input, result).flatMap((c) => c.relationIds))
        for (const d of input.decisions) {
          const supported = input.claims.every((c) => c.supported !== 'nein')
          if (!supported) continue
          for (const id of result.reviews.get(d.id)?.relationIds ?? []) {
            expect(listed.has(id)).toBe(true)
          }
        }
      }),
      { numRuns: 2000 },
    )
  })

  it('ist die Kennung eines Konflikts unabhängig von der Richtung', () => {
    expect(conflictId('B', 'A')).toBe(conflictId('A', 'B'))
  })
})
