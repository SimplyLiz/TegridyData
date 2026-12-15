import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  type Claim,
  computeStates,
  type Decision,
  type Relation,
  type RelationKind,
  type State,
  type StateInput,
} from './state.ts'

/** Jede Aussage steht in einer eigenen Fassung: Aussage „A“ in „vA“. */
const claim = (id: string, over: Partial<Claim> = {}): Claim => ({
  id,
  versionId: `v${id}`,
  modality: 'gilt',
  supported: 'ja',
  ...over,
})

/** `rel('B löst ab A')`, Kennung ist der Text selbst. Belegstelle ohne Angabe in der Fassung von A. */
function rel(text: string, evidence?: string[]): Relation {
  const match = /^(\S+) (.+) (\S+)$/.exec(text)
  const [, a = '', kind = '', b = ''] = match ?? []
  const base = { id: text, a, b, evidenceVersionIds: evidence ?? [`v${a}`] }
  if (kind === 'löst ab') return { ...base, kind, extent: 'ganz' }
  if (kind === 'löst teilweise ab') return { ...base, kind: 'löst ab', extent: 'teilweise' }
  return { ...base, kind: kind as Exclude<RelationKind, 'löst ab'> }
}

const prefer = (preferredId: string, otherId: string): Decision => ({
  id: `${preferredId} vor ${otherId}`,
  revoked: false,
  knownRelationIds: [],
  kind: 'vorrang',
  preferredId,
  otherId,
})
const dismiss = (a: string, b: string): Decision => ({
  id: `${a}/${b} verworfen`,
  revoked: false,
  knownRelationIds: [],
  kind: 'verworfen',
  claimIds: [a, b],
})
const knowing = (decision: Decision, ...knownRelationIds: string[]): Decision => ({
  ...decision,
  knownRelationIds,
})

interface Setup {
  relations?: (string | Relation)[]
  decisions?: Decision[]
  /** Abgewählte Fassungen. */
  off?: string[]
  unreconciled?: string[]
  claims?: Claim[]
}

/** Aussagen ergeben sich aus `ids`, einzelne lassen sich über `claims` ersetzen. */
function input(ids: string, setup: Setup = {}): StateInput {
  const claims = ids.split(' ').map((id) => setup.claims?.find((c) => c.id === id) ?? claim(id))
  const relations = (setup.relations ?? []).map((r) => (typeof r === 'string' ? rel(r) : r))
  const versions = [
    ...claims.map((c) => c.versionId),
    ...relations.flatMap((r) => r.evidenceVersionIds),
  ]
  return {
    claims,
    relations,
    decisions: setup.decisions ?? [],
    activeVersionIds: new Set(versions.filter((v) => !setup.off?.includes(v))),
    reconciledClaimIds: new Set(
      claims.map((c) => c.id).filter((id) => !setup.unreconciled?.includes(id)),
    ),
  }
}

const run = (ids: string, setup?: Setup) => computeStates(input(ids, setup))

function states(ids: string, setup?: Setup): Record<string, State> {
  return Object.fromEntries([...run(ids, setup).claims].map(([id, c]) => [id, c.state]))
}

const clear = 'kein Widerspruch bekannt'

describe('Szenarien aus Abschnitt 5.3', () => {
  it('B löst A ab, C löst B ab: A und B überholt, C gilt', () => {
    const relations = ['B löst ab A', 'C löst ab B']
    const expected = { A: 'überholt', B: 'überholt', C: clear }
    expect(states('A B C', { relations })).toEqual(expected)
    const withConflicts = [...relations, 'A widerspricht B', 'B widerspricht C', 'A widerspricht C']
    expect(states('A B C', { relations: withConflicts })).toEqual(expected)
  })

  it.each([2, 3, 4, 7, 2000])('Kreis der Länge %i: alle Beteiligten umstritten', (length) => {
    const ids = Array.from({ length }, (_, i) => `K${i}`)
    const relations = ids.map((id, i) => `${id} löst ab ${ids[(i + 1) % length]}`)
    expect(new Set(Object.values(states(ids.join(' '), { relations })))).toEqual(
      new Set(['umstritten']),
    )
  })

  it('B löst A nur für Neukunden ab: A teilweise überholt', () => {
    const result = run('A B', { relations: ['B löst teilweise ab A', 'A widerspricht B'] })
    expect(result.claims.get('A')).toEqual({
      state: 'teilweise überholt',
      reasons: [
        {
          state: 'teilweise überholt',
          counterpartId: 'B',
          relationIds: ['B löst teilweise ab A'],
          decisionIds: [],
        },
      ],
    })
    expect(result.claims.get('B')).toEqual({ state: clear, reasons: [] })
  })

  describe('zwei Klarstellungen widersprechen sich: keine löst auf', () => {
    it('wenn sie dieselben zwei Aussagen gegensätzlich ordnen', () => {
      const relations = ['A widerspricht B', rel('A löst ab B', ['vX']), rel('B löst ab A', ['vY'])]
      const result = run('A B', { relations })
      for (const id of ['A', 'B']) {
        const found = result.claims.get(id)
        expect(found?.state).toBe('umstritten')
        expect(found?.reasons[0]?.relationIds).toEqual(['A löst ab B', 'B löst ab A'])
      }
    })

    it('wenn eine ablöst und die andere vereinbar sagt', () => {
      const relations = [rel('B löst ab A', ['vX']), rel('A vereinbar B', ['vY'])]
      const result = run('A B', { relations })
      expect(result.claims.get('A')).toMatchObject({
        state: 'umstritten',
        reasons: [{ relationIds: ['A vereinbar B', 'B löst ab A'] }],
      })
      expect(result.claims.get('B')?.state).toBe('umstritten')
      expect(states('A B', { relations, off: ['vY'] })).toEqual({ A: 'überholt', B: clear })
    })

    const opposed = ['A widerspricht B', 'C löst ab A', 'D löst ab B', 'C widerspricht D']

    it('wenn jede eine andere Seite ablöst, und beide stehen bei den Gründen', () => {
      const result = run('A B C D', { relations: opposed })
      for (const { state } of result.claims.values()) expect(state).toBe('umstritten')
      for (const [id, other] of [
        ['A', 'B'],
        ['B', 'A'],
      ] as const) {
        const reason = result.claims.get(id)?.reasons.find((r) => r.counterpartId === other)
        expect(reason?.relationIds).toEqual(['A widerspricht B', 'C löst ab A', 'D löst ab B'])
      }
    })

    it('bis eine von ihnen abgewählt wird', () => {
      expect(states('A B C D', { relations: opposed, off: ['vD'] })).toMatchObject({
        A: 'überholt',
        B: clear,
        C: clear,
      })
    })

    it('Auslegung: ist eine davon überholt, wirkt nur die andere', () => {
      const relations = [...opposed, 'E löst ab C']
      expect(states('A B C D E', { relations })).toEqual({
        A: 'umstritten',
        B: 'überholt',
        C: 'überholt',
        D: clear,
        E: clear,
      })
      expect(states('A B C D', { relations: opposed, decisions: [prefer('D', 'C')] })).toEqual({
        A: 'umstritten',
        B: 'überholt',
        C: 'überholt',
        D: clear,
      })
    })

    it('Auslegung: ein Widerspruch von anderer Seite hebt eine belegte Ablösung nicht auf', () => {
      const relations = ['B löst ab A', 'B widerspricht D']
      expect(states('A B D', { relations })).toEqual({
        A: 'überholt',
        B: 'umstritten',
        D: 'umstritten',
      })
    })
  })

  it('Quelle der Belegstelle abgewählt: Ablösung entfällt, Konflikt wieder offen', () => {
    const relations = [rel('B löst ab A', ['vX'])]
    expect(states('A B', { relations })).toEqual({ A: 'überholt', B: clear })
    const result = run('A B', { relations, off: ['vX'] })
    expect(result.claims.get('A')).toEqual({
      state: 'umstritten',
      reasons: [
        { state: 'umstritten', counterpartId: 'B', relationIds: ['B löst ab A'], decisionIds: [] },
      ],
    })
    expect(result.claims.get('B')?.state).toBe('umstritten')
  })

  describe('neues Dokument widerspricht einer Entscheidung: sie gilt weiter, „bitte prüfen“', () => {
    const decisions = [prefer('A', 'B')]

    it.each([
      ['C widerspricht A', 'umstritten'],
      ['C löst ab A', 'überholt'],
      ['C löst teilweise ab A', 'teilweise überholt'],
    ])('dritte Aussage: %s', (relation, state) => {
      const result = run('A B C', { relations: ['A widerspricht B', relation], decisions })
      expect(result.claims.get('B')?.state).toBe('überholt')
      expect(result.claims.get('A')?.state).toBe(state)
      expect([...result.reviews]).toEqual([
        ['A vor B', { relationIds: [relation], decisionIds: [] }],
      ])
    })

    it.each(['B löst ab A', 'A vereinbar B'])('neuer Beleg zum selben Paar: %s', (text) => {
      const result = run('A B', { relations: [rel(text, ['vX'])], decisions })
      expect(result.claims.get('A')?.state).toBe(clear)
      expect(result.claims.get('B')?.state).toBe('überholt')
      expect(result.reviews.get('A vor B')?.relationIds).toEqual([text])
      expect(
        run('A B', { relations: [rel(text, ['vX'])], decisions, off: ['vX'] }).reviews,
      ).toEqual(new Map())
    })

    it('eine belegte Ablösung hebt einen verworfenen Konflikt nicht auf', () => {
      const result = run('A B', { relations: ['B löst ab A'], decisions: [dismiss('A', 'B')] })
      expect(result.claims.get('A')?.state).toBe(clear)
      expect(result.reviews.get('A/B verworfen')?.relationIds).toEqual(['B löst ab A'])
    })

    it('ohne Markierung, wenn nur die unterlegene Seite betroffen ist', () => {
      const relations = ['A widerspricht B', 'C widerspricht B']
      const result = run('A B C', { relations, decisions })
      expect(result.claims.get('C')?.state).toBe(clear)
      expect(result.reviews.size).toBe(0)
    })

    it('Auslegung: Widerspruch einer dritten Aussage markiert einen verworfenen Konflikt nicht', () => {
      const relations = ['A widerspricht B', 'C widerspricht A']
      const result = run('A B C', { relations, decisions: [dismiss('A', 'B')] })
      expect(result.claims.get('A')?.state).toBe('umstritten')
      expect(result.claims.get('B')?.state).toBe(clear)
      expect(result.reviews.size).toBe(0)
    })
  })
})

describe('Zustandstabelle', () => {
  it('noch nicht abgeglichen', () => {
    expect(states('A B', { unreconciled: ['A'] })).toEqual({
      A: 'noch nicht abgeglichen',
      B: clear,
    })
  })

  it.each(['gleich', 'ohne Bezug', 'vereinbar'])('kein Widerspruch bekannt bei: %s', (kind) => {
    const result = run('A B', { relations: [`A ${kind} B`] })
    expect(result.claims.get('A')).toEqual({ state: clear, reasons: [] })
    expect(result.claims.get('B')).toEqual({ state: clear, reasons: [] })
  })

  it('umstritten: beide Seiten nennen die jeweils andere', () => {
    const result = run('A B', { relations: ['A widerspricht B'] })
    expect(result.claims.get('A')).toMatchObject({
      state: 'umstritten',
      reasons: [{ counterpartId: 'B', relationIds: ['A widerspricht B'] }],
    })
    expect(result.claims.get('B')).toMatchObject({
      state: 'umstritten',
      reasons: [{ counterpartId: 'A' }],
    })
  })

  it('nicht umstritten, wenn die Gegenseite abgelöst oder abgewählt ist', () => {
    const relations = ['A widerspricht B', 'C löst ab B']
    expect(states('A B C', { relations })).toEqual({ A: clear, B: 'überholt', C: clear })
    expect(states('A B', { relations: ['A widerspricht B'], off: ['vB'] }).A).toBe(clear)
  })

  it('weiter umstritten, wenn die Gegenseite nur teilweise überholt ist', () => {
    const relations = ['A widerspricht B', 'C löst teilweise ab B']
    expect(states('A B C', { relations })).toEqual({ A: 'umstritten', B: 'umstritten', C: clear })
  })

  it('zu klären', () => {
    expect(states('A B', { relations: ['A unklar B'] })).toEqual({ A: 'zu klären', B: 'zu klären' })
  })

  it('überholt durch Vorrang des Nutzers, auch ohne Relation', () => {
    const result = run('A B', { decisions: [prefer('A', 'B')] })
    expect(result.claims.get('A')?.state).toBe(clear)
    expect(result.claims.get('B')).toEqual({
      state: 'überholt',
      reasons: [
        { state: 'überholt', counterpartId: 'A', relationIds: [], decisionIds: ['A vor B'] },
      ],
    })
  })
})

describe('Ablösung und Belegquelle', () => {
  it('vererbt Ablösung nicht über gleich', () => {
    const relations = ['A gleich V', 'B löst ab A']
    expect(states('A V B', { relations })).toEqual({ A: 'überholt', V: clear, B: clear })
  })

  it('vererbt weder Teilablösung noch Vorrang über gleich', () => {
    const relations = ['A gleich V', 'B löst teilweise ab A']
    expect(states('A V B', { relations }).V).toBe(clear)
    const decisions = [prefer('B', 'A')]
    expect(states('A V B', { relations: ['A gleich V'], decisions }).V).toBe(clear)
  })

  it('vereinbar räumt den Konflikt nur mit ausgewählter Belegquelle aus', () => {
    const relations = ['A widerspricht B', rel('A vereinbar B', ['vX'])]
    expect(states('A B', { relations })).toEqual({ A: clear, B: clear })
    expect(states('A B', { relations, off: ['vX'] })).toEqual({ A: 'umstritten', B: 'umstritten' })
    const only = [rel('A vereinbar B', ['vX'])]
    expect(states('A B', { relations: only, off: ['vX'] }).A).toBe('umstritten')
  })

  it('eine abgewählte ablösende Aussage löst nichts ab und widerspricht nicht', () => {
    const relations = [rel('B löst ab A', ['vX'])]
    expect(states('A B', { relations, off: ['vB'] }).A).toBe(clear)
  })

  it.each(['B löst ab A', 'A vereinbar B'])(
    'Auslegung: ohne Belegstelle umstritten: %s',
    (text) => {
      expect(states('A B', { relations: [rel(text, [])] }).A).toBe('umstritten')
    },
  )

  it('Auslegung: von mehreren Belegstellen müssen alle Quellen ausgewählt sein', () => {
    const relations = [rel('B löst ab A', ['vX', 'vY'])]
    expect(states('A B', { relations }).A).toBe('überholt')
    expect(states('A B', { relations, off: ['vY'] }).A).toBe('umstritten')
  })

  it('Auslegung: abgewählte Aussagen werden am aktiven Bestand gemessen', () => {
    const relations = ['A widerspricht B']
    expect(states('A B', { relations, off: ['vB'] })).toEqual({ A: clear, B: 'umstritten' })
  })
})

describe('Modalität und Stützung', () => {
  it.each(['vorgeschlagen', 'abgelehnt', 'hypothetisch'] as const)(
    'eine Aussage mit Modalität %s widerspricht nicht und löst nicht ab',
    (modality) => {
      const claims = [claim('B', { modality })]
      for (const relation of ['A widerspricht B', 'B löst ab A', rel('B löst ab A', [])]) {
        expect(states('A B', { claims, relations: [relation] })).toEqual({ A: clear, B: clear })
      }
    },
  )

  it('eine nicht gestützte Aussage löst nichts aus', () => {
    const claims = [claim('B', { supported: 'nein' })]
    for (const relation of ['A widerspricht B', 'B löst ab A', 'A unklar B']) {
      expect(states('A B', { claims, relations: [relation] }).A).toBe(clear)
    }
  })

  it('Auslegung: solange eine Seite ungeprüft ist, bleibt eine Ablösung ein Widerspruch', () => {
    for (const id of ['A', 'B']) {
      const claims = [claim(id, { supported: 'ungeprüft' })]
      expect(states('A B', { claims, relations: ['B löst ab A'] }).A).toBe('umstritten')
    }
  })
})

describe('Kreise', () => {
  it('lässt Aussagen außerhalb des Kreises unberührt', () => {
    const relations = ['A löst ab B', 'B löst ab A', 'A löst ab Z', 'N löst ab M']
    expect(states('A B Z M N', { relations })).toEqual({
      A: 'umstritten',
      B: 'umstritten',
      Z: 'überholt',
      M: 'überholt',
      N: clear,
    })
  })

  it('ist aufgelöst, sobald ein Beteiligter abgewählt ist', () => {
    const relations = ['A löst ab B', 'B löst ab C', 'C löst ab A']
    expect(states('A B C', { relations, off: ['vA'] })).toMatchObject({ B: clear, C: 'überholt' })
  })

  it('Auslegung: auch Teilablösungen bilden einen Kreis', () => {
    const relations = ['A löst teilweise ab B', 'B löst ab A']
    expect(states('A B', { relations })).toEqual({ A: 'umstritten', B: 'umstritten' })
  })

  it('Auslegung: löst eine Aussage von außen einen Beteiligten ab, bleibt der Rest umstritten', () => {
    const relations = ['A löst ab B', 'B löst ab A', 'D löst ab A']
    expect(states('A B D', { relations })).toEqual({ A: 'überholt', B: 'umstritten', D: clear })
  })

  it('ein Vorrang des Nutzers löst einen Kreis aus zweien auf', () => {
    const relations = ['A löst ab B', 'B löst ab A']
    expect(states('A B', { relations, decisions: [prefer('A', 'B')] })).toEqual({
      A: clear,
      B: 'überholt',
    })
  })

  it('Auslegung: schließt ein Vorrang einen Kreis, gilt er weiter und die übrigen sind umstritten', () => {
    const relations = ['B löst ab C', 'C löst ab A']
    const result = run('A B C', { relations, decisions: [prefer('A', 'B')] })
    expect([...result.claims].map(([id, c]) => [id, c.state])).toEqual([
      ['A', 'umstritten'],
      ['B', 'überholt'],
      ['C', 'umstritten'],
    ])
    expect(result.reviews.get('A vor B')?.relationIds).toEqual(['C löst ab A'])
  })
})

describe('Entscheidungen des Nutzers', () => {
  const relations = ['A widerspricht B']

  it('ein verworfener Konflikt ist für beide Seiten erledigt, andere bleiben offen', () => {
    const decisions = [dismiss('B', 'A')]
    expect(states('A B', { relations, decisions })).toEqual({ A: clear, B: clear })
    expect(states('A B', { relations: ['A unklar B'], decisions }).A).toBe(clear)
    const more = [...relations, 'A widerspricht C']
    expect(states('A B C', { relations: more, decisions })).toEqual({
      A: 'umstritten',
      B: clear,
      C: 'umstritten',
    })
  })

  it.each([dismiss('A', 'B'), prefer('A', 'B')])('widerrufen wirkt $id nicht', (decision) => {
    const result = run('A B', { relations, decisions: [{ ...decision, revoked: true }] })
    expect(result.claims.get('B')?.state).toBe('umstritten')
    expect(result.reviews.size).toBe(0)
  })

  it('Auslegung: der Vorrang ruht, solange die bevorzugte Seite abgewählt ist', () => {
    const setup = { relations, decisions: [prefer('A', 'B')] }
    expect(states('A B', setup).B).toBe('überholt')
    expect(states('A B', { ...setup, off: ['vA'] }).B).toBe(clear)
    expect(states('A B', { ...setup, off: ['vB'] }).A).toBe(clear)
  })

  it('Auslegung: widersprüchliche Entscheidungen zum selben Paar wirken nicht', () => {
    for (const other of [prefer('B', 'A'), dismiss('A', 'B')]) {
      const decisions = [prefer('A', 'B'), other]
      const result = run('A B', { decisions })
      expect([...result.claims.values()].map((c) => c.state)).toEqual(['umstritten', 'umstritten'])
      expect([...result.reviews.keys()].sort()).toEqual(decisions.map((d) => d.id).sort())
    }
  })

  it('Auslegung: ein Kreis aus Vorrängen wirkt nicht und wird markiert', () => {
    const decisions = [prefer('A', 'B'), prefer('B', 'C'), prefer('C', 'A'), prefer('X', 'Y')]
    const result = run('A B C X Y', { decisions })
    for (const id of ['A', 'B', 'C']) expect(result.claims.get(id)?.state).toBe('umstritten')
    expect(result.claims.get('Y')?.state).toBe('überholt')
    expect(result.reviews.size).toBe(3)
    expect(result.reviews.get('A vor B')?.decisionIds).toEqual(['A vor B', 'B vor C', 'C vor A'])
  })

  it('Auslegung: fehlt eine Aussage der Entscheidung, wirkt sie nicht und wird markiert', () => {
    const result = run('A', { decisions: [prefer('weg', 'A')] })
    expect(result.claims.get('A')?.state).toBe(clear)
    expect(result.reviews.get('weg vor A')).toEqual({ relationIds: [], decisionIds: [] })
  })
})

describe('„bitte prüfen“ trifft nur, was nach der Entscheidung dazukam', () => {
  it.each([
    [prefer('A', 'B'), 'B löst ab A'],
    [prefer('A', 'B'), 'A vereinbar B'],
    [prefer('A', 'B'), 'C widerspricht A'],
    [prefer('A', 'B'), 'C löst ab A'],
    [dismiss('A', 'B'), 'B löst ab A'],
  ])('$id, bekannt war: %s', (decision, relation) => {
    const relations = ['A widerspricht B', relation]
    const unaware = run('A B C', { relations, decisions: [decision] })
    expect(unaware.reviews.get(decision.id)?.relationIds).toEqual([relation])
    const aware = run('A B C', { relations, decisions: [knowing(decision, relation)] })
    expect(aware.reviews.size).toBe(0)
    expect(aware.claims).toEqual(unaware.claims)
  })

  it('Neues wird gemeldet, das Bekannte daneben nicht', () => {
    const relations = ['C widerspricht A', 'D widerspricht A']
    const decision = knowing(prefer('A', 'B'), 'C widerspricht A')
    const result = run('A B C D', { relations, decisions: [decision] })
    expect(result.reviews.get('A vor B')?.relationIds).toEqual(['D widerspricht A'])
    const confirmed = knowing(decision, ...relations)
    expect(run('A B C D', { relations, decisions: [confirmed] }).reviews.size).toBe(0)
  })

  it('noch einmal dasselbe zu entscheiden hakt auch die frühere Entscheidung ab', () => {
    const relations = ['C widerspricht A']
    const again = { ...knowing(prefer('A', 'B'), ...relations), id: 'erneut' }
    const decisions = [prefer('A', 'B'), again]
    expect(run('A B C', { relations, decisions }).reviews.size).toBe(0)
    const revoked = [prefer('A', 'B'), { ...again, revoked: true }]
    expect([...run('A B C', { relations, decisions: revoked }).reviews.keys()]).toEqual(['A vor B'])
  })

  it('Entscheidungen, die sich ausschließen, bleiben trotz Kenntnis gemeldet', () => {
    const relations = ['A löst ab B', 'B löst ab A']
    const pair = [prefer('A', 'B'), prefer('B', 'A')].map((d) => knowing(d, ...relations))
    expect(run('A B', { relations, decisions: pair }).reviews.size).toBe(2)
    const circle = [prefer('A', 'B'), prefer('B', 'C'), prefer('C', 'A')]
    const decisions = circle.map((d) => knowing(d, ...relations))
    expect(run('A B C', { relations, decisions }).reviews.size).toBe(3)
  })

  it('eine fehlende Aussage bleibt trotz Kenntnis gemeldet', () => {
    const decisions = [knowing(prefer('weg', 'A'), 'früher')]
    expect(run('A', { decisions }).reviews.has('weg vor A')).toBe(true)
  })
})

describe('mehrere Bedingungen zugleich', () => {
  it.each<[string, string[], State]>([
    ['überholt vor umstritten', ['B löst ab A', 'A widerspricht C'], 'überholt'],
    ['überholt vor zu klären', ['B löst ab A', 'A unklar C'], 'überholt'],
    ['überholt vor teilweise überholt', ['B löst ab A', 'C löst teilweise ab A'], 'überholt'],
    ['umstritten vor teilweise', ['B löst teilweise ab A', 'A widerspricht C'], 'umstritten'],
    ['umstritten vor zu klären', ['A unklar B', 'A widerspricht C'], 'umstritten'],
    ['Auslegung: zu klären vor teilweise', ['B löst teilweise ab A', 'A unklar C'], 'zu klären'],
  ])('%s, beide Gründe bleiben sichtbar', (_name, relations, state) => {
    const found = run('A B C', { relations }).claims.get('A')
    expect(found?.state).toBe(state)
    expect(found?.reasons.flatMap((r) => r.relationIds).sort()).toEqual([...relations].sort())
    expect(found?.reasons[0]?.state).toBe(state)
  })

  it.each<[string, State]>([
    ['A widerspricht B', 'umstritten'],
    ['A unklar B', 'zu klären'],
    ['B löst teilweise ab A', 'teilweise überholt'],
    ['B löst ab A', 'überholt'],
  ])('Auslegung: ein bekannter Befund geht vor „noch nicht abgeglichen“: %s', (text, state) => {
    expect(states('A B', { relations: [text], unreconciled: ['A'] }).A).toBe(state)
  })

  it('Auslegung: zu klären bleibt, auch wenn die Gegenseite überholt ist', () => {
    expect(states('A B C', { relations: ['A unklar B', 'C löst ab B'] }).A).toBe('zu klären')
  })
})

describe('Eingabe', () => {
  it('lehnt Relationen zu unbekannten Aussagen und zu sich selbst ab', () => {
    for (const relation of ['A widerspricht weg', 'A löst ab A']) {
      expect(() => run('A', { relations: [relation] })).toThrow(relation)
    }
  })

  const ids = ['A', 'B', 'C', 'D', 'E']
  const two = fc.shuffledSubarray(ids, { minLength: 2, maxLength: 2 })
  const kinds = ['löst ab', 'löst teilweise ab', 'widerspricht', 'vereinbar', 'unklar', 'gleich']
  const anyInput = fc
    .record({
      relations: fc.array(fc.tuple(two, fc.constantFrom(...kinds), fc.subarray(['vX', 'vY'])), {
        maxLength: 12,
      }),
      decisions: fc.array(fc.tuple(two, fc.boolean()), { maxLength: 4 }),
      off: fc.subarray(['vA', 'vB', 'vX']),
      unreconciled: fc.subarray(ids),
    })
    .map(({ relations, decisions, off, unreconciled }) =>
      input(ids.join(' '), {
        relations: relations.map(([[a, b], kind, evidence], i) => ({
          ...rel(`${a} ${kind} ${b}`, evidence),
          id: `r${i}`,
        })),
        decisions: decisions.map(([[a = '', b = ''], wins], i) => ({
          ...(wins ? prefer(a, b) : dismiss(a, b)),
          id: `d${i}`,
        })),
        off,
        unreconciled,
      }),
    )

  it('das Ergebnis hängt nicht von der Reihenfolge ab', () => {
    const shuffled = anyInput.chain((given) =>
      fc.record({
        given: fc.constant(given),
        claims: fc.shuffledSubarray([...given.claims], { minLength: given.claims.length }),
        relations: fc.shuffledSubarray([...given.relations], { minLength: given.relations.length }),
        decisions: fc.shuffledSubarray([...given.decisions], { minLength: given.decisions.length }),
      }),
    )
    fc.assert(
      fc.property(shuffled, ({ given, ...order }) => {
        expect(computeStates({ ...given, ...order })).toEqual(computeStates(given))
      }),
      { numRuns: 1000 },
    )
  })

  it('Kenntnis ändert nie einen Zustand und nimmt nur Bekanntes aus den Meldungen', () => {
    const given = fc.tuple(anyInput, fc.subarray(Array.from({ length: 12 }, (_, i) => `r${i}`)))
    fc.assert(
      fc.property(given, ([unaware, known]) => {
        const decisions = unaware.decisions.map((d) => knowing(d, ...known))
        const before = computeStates(unaware)
        const after = computeStates({ ...unaware, decisions })
        expect(after.claims).toEqual(before.claims)
        for (const [id, { relationIds, decisionIds }] of before.reviews) {
          const news = relationIds.filter((r) => !known.includes(r))
          const isGone = relationIds.length > 0 && news.length === 0 && decisionIds.length === 0
          expect(after.reviews.get(id)).toEqual(
            isGone ? undefined : { relationIds: news, decisionIds },
          )
        }
      }),
      { numRuns: 1000 },
    )
  })

  it('überholt ist nur, wofür es eine belegte Ablösung oder einen Vorrang gibt', () => {
    fc.assert(
      fc.property(anyInput, (given) => {
        for (const [id, { state, reasons }] of computeStates(given).claims) {
          if (state !== 'überholt') continue
          const [reason] = reasons
          const proven = given.relations.some(
            (r) =>
              reason?.relationIds.includes(r.id) &&
              r.kind === 'löst ab' &&
              r.b === id &&
              r.evidenceVersionIds.length > 0 &&
              r.evidenceVersionIds.every((v) => given.activeVersionIds.has(v)),
          )
          expect(proven || reason?.decisionIds.length).toBeTruthy()
          expect(given.activeVersionIds.has(`v${reason?.counterpartId}`)).toBe(true)
        }
      }),
      { numRuns: 1000 },
    )
  })
})
