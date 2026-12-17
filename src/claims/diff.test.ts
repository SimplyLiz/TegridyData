import { describe, expect, it } from 'vitest'
import { loadDiffSet } from '../../evals/diff/load.ts'
import type { SplitText } from '../import/match.ts'
import { splitPassages } from '../passages/split.ts'
import { carryOver } from './carry.ts'
import { testRelation as rel, testStock } from './conflict-fixture.ts'
import { findConflicts } from './conflicts.ts'
import { type DiffClaim, type DiffInput, knowledgeDiff, pairVersions, sameTopic } from './diff.ts'
import { computeStates, type Relation } from './state.ts'

type Topic = string | [id: string, subject: string, attribute?: string]
const claim = (topic: Topic): DiffClaim => {
  const [id, subject, attribute = 'Preis'] =
    typeof topic === 'string' ? [topic, 'Stundensatz'] : topic
  return { id, subject, attribute }
}

interface Setup {
  /** Aussagen der neuen Fassung, „N…“. */
  own?: Topic[]
  /** Aussagen der vorigen Fassung, „V…“. */
  previous?: Topic[]
  others?: Topic[]
  relations?: Relation[]
  missing?: DiffInput['missing']
  /** Die vorige Fassung bleibt neben der neuen ausgewählt. */
  both?: boolean
}

/** Ohne die Fassung „vN“ gilt die vorige „vV“, mit ihr nicht mehr. */
function stocks({ own = [], previous = [], others = [], relations = [], both = false }: Setup) {
  const ids = [...previous, ...others, ...own].map((t) => claim(t).id)
  return {
    before: testStock(ids, relations, { off: ['vN'] }),
    after: testStock(ids, relations, { off: both ? [] : ['vV'] }),
  }
}

/** Je Eintrag: Art, vorher, nachher. */
function diff(setup: Setup) {
  const { before, after } = stocks(setup)
  return knowledgeDiff({
    own: (setup.own ?? []).map(claim),
    previous: (setup.previous ?? []).map(claim),
    others: (setup.others ?? []).map(claim),
    relations: setup.relations ?? [],
    before: findConflicts(before, computeStates(before)),
    after: findConflicts(after, computeStates(after)),
    missing: setup.missing === undefined ? new Map() : setup.missing,
  }).map((item) => [item.kind, item.before, item.after])
}

describe('neuer Preis für einen neuen Zeitraum', () => {
  // 54 € für 2026 (V1), 62 € für 2027 (N1): verträglich, belegt durch den Zeitraum der neuen Fassung.
  const setup: Setup = {
    previous: ['V1'],
    own: ['N1'],
    relations: [rel('N1 vereinbar V1', 'vN')],
  }

  it('zeigt alten und neuen Wert als eine Änderung', () => {
    expect(diff(setup)).toEqual([['geändert', 'V1', 'N1']])
  })

  it('lässt den alten Wert für seinen Zeitraum gelten', () => {
    for (const both of [false, true]) {
      const { after } = stocks({ ...setup, both })
      const { claims } = computeStates(after)
      expect(claims.get('V1')?.state).toBe('kein Widerspruch bekannt')
      expect(claims.get('N1')?.state).toBe('kein Widerspruch bekannt')
      expect(findConflicts(after, computeStates(after))).toEqual([])
    }
  })

  it('zeigt die Änderung auch, wenn der Beleg zusätzlich in der abgewählten Fassung liegt', () => {
    expect(diff({ ...setup, relations: [rel('N1 vereinbar V1', 'vV', 'vN')] })).toEqual([
      ['geändert', 'V1', 'N1'],
    ])
  })

  it('ergibt auch dann nur eine Änderung, wenn beide Fassungen ausgewählt sind', () => {
    for (const kind of ['vereinbar', 'widerspricht', 'löst ab', 'löst teilweise ab']) {
      const relations = [rel(`N1 ${kind} V1`, 'vN')]
      expect(diff({ ...setup, relations, both: true }), kind).toEqual([['geändert', 'V1', 'N1']])
    }
  })

  it('ist kein neuer Wert an der Stelle des alten, wenn der alte auch noch dasteht', () => {
    const relations = [rel('N1 gleich V1'), rel('N2 vereinbar V1', 'vN')]
    expect(diff({ previous: ['V1'], own: ['N1', 'N2'], relations })).toEqual([['neu', null, 'N2']])
  })
})

describe('Konflikte im Diff', () => {
  const clash = rel('B widerspricht A')

  it('zeigt den aufgelösten Konflikt bei dem Dokument, das ihn auflöst', () => {
    const setup = { others: ['A', 'B'], own: [['N1', 'Beschluss 7', 'Auslegung'] as Topic] }
    for (const [by, entry] of [
      [rel('B löst ab A', 'vN'), ['klärt', 'A', 'B']],
      [rel('A vereinbar B', 'vN'), ['klärt', 'A', 'B']],
    ] as const) {
      expect(diff({ ...setup, relations: [clash, by] })).toEqual([entry, ['neu', null, 'N1']])
    }
  })

  it('wiederholt die neue Aussage die bevorzugte Seite, klärt sie den Konflikt und bestätigt diese', () => {
    const relations = [clash, rel('N1 löst ab A'), rel('N1 gleich B')]
    expect(diff({ others: ['A', 'B'], own: ['N1'], relations })).toEqual([
      ['klärt', 'A', 'B'],
      ['bestätigt', 'B', 'N1'],
    ])
  })

  it('zeigt einen neuen Widerspruch mit der neuen Aussage als „nachher“', () => {
    expect(diff({ others: ['A'], own: ['N1'], relations: [rel('A widerspricht N1')] })).toEqual([
      ['widerspricht', 'A', 'N1'],
    ])
  })

  it('nennt die neue Aussage auch bei gleichem Vorrang als „nachher“', () => {
    const resolved = (claimIds: [string, string]) =>
      knowledgeDiff({
        own: [claim('N1')],
        previous: [],
        others: [claim('A')],
        relations: [],
        before: [],
        after: [
          {
            id: 'x',
            status: 'aufgelöst',
            claimIds,
            preferredId: null,
            resolvedBy: [],
            relationIds: [],
            decisionId: null,
          },
        ],
        missing: null,
      })
    const entry = { kind: 'klärt', before: 'A', after: 'N1', conflictId: 'x' }
    expect(resolved(['A', 'N1'])).toEqual([entry])
    expect(resolved(['N1', 'A'])).toEqual([entry])
  })

  it('öffnet sich ein Konflikt wieder, weil die neue Fassung die Klärung nicht mehr enthält, steht er da', () => {
    const relations = [clash, rel('B löst ab A', 'vV')]
    expect(diff({ others: ['A', 'B'], previous: [], own: [], relations })).toEqual([
      ['widerspricht', 'A', 'B'],
    ])
  })

  it('schweigt zu einem Konflikt, den schon die vorige Fassung hatte', () => {
    for (const kind of ['widerspricht', 'löst ab']) {
      const relations = [rel(`V1 ${kind} A`), rel(`N1 ${kind} A`), rel('N1 gleich V1')]
      for (const both of [false, true]) {
        expect(diff({ others: ['A'], previous: ['V1'], own: ['N1'], relations, both })).toEqual([])
      }
    }
  })

  it('meldet ihn, wenn die neue Fassung ihn erst auflöst', () => {
    const relations = [
      rel('V1 widerspricht A'),
      rel('N1 widerspricht A'),
      rel('N1 löst ab A', 'vN'),
      rel('N1 gleich V1'),
    ]
    expect(diff({ others: ['A'], previous: ['V1'], own: ['N1'], relations })).toEqual([
      ['löst ab', 'A', 'N1'],
    ])
  })

  it('lässt weg, was nur zu klären ist, und meldet die Aussage als neu', () => {
    expect(diff({ others: ['A'], own: ['N1'], relations: [rel('N1 unklar A')] })).toEqual([
      ['neu', null, 'N1'],
    ])
  })
})

describe('übrige Arten', () => {
  it('neu und bestätigt', () => {
    expect(diff({ own: ['N1'] })).toEqual([['neu', null, 'N1']])
    expect(diff({ others: ['A'], own: ['N1'], relations: [rel('N1 gleich A')] })).toEqual([
      ['bestätigt', 'A', 'N1'],
    ])
  })

  it('eine fehlende Aussage erscheint nach dem Ergebnis der gezielten Prüfung', () => {
    const gone = (missing: DiffInput['missing']) => diff({ previous: ['V1'], missing })
    expect(gone(new Map([['V1', 'nein']]))).toEqual([['entfallen', 'V1', null]])
    expect(gone(new Map([['V1', 'unklar']]))).toEqual([['nicht erneut gefunden', 'V1', null]])
    expect(gone(new Map([['V1', 'ja']]))).toEqual([])
    expect(gone(null)).toEqual([])
    // Fertig, aber ohne Ergebnis: nicht still verschwinden lassen.
    expect(gone(new Map())).toEqual([['nicht erneut gefunden', 'V1', null]])
  })
})

describe('pairVersions', () => {
  const pairs = (own: Topic[], previous: Topic[], relations: Relation[]) => {
    const result = pairVersions(own.map(claim), previous.map(claim), relations)
    return { changed: Object.fromEntries(result.changed), missing: result.missing }
  }

  it('vergleicht Themen ohne Rücksicht auf Schreibung und Leerraum', () => {
    const a = { subject: 'Wartung  Plus', attribute: 'Preis' }
    expect(sameTopic(a, { subject: 'wartung plus', attribute: 'Laufzeit' })).toBe(true)
    expect(sameTopic(a, { subject: 'Basis', attribute: 'Laufzeit' })).toBe(false)
  })

  // Preistabelle: Alle Zeilen haben dasselbe Merkmal, verschiedene Zeilen sind verträglich.
  it('verschweigt keine gestrichene Zeile, die mit einer geänderten nur verträglich ist', () => {
    const relations = [rel('N1 löst ab V1'), rel('N1 vereinbar V2')]
    expect(
      pairs(
        [['N1', 'Basis']],
        [
          ['V1', 'Basis'],
          ['V2', 'Premium'],
        ],
        relations,
      ),
    ).toEqual({
      changed: { N1: 'V1' },
      missing: ['V2'],
    })
  })

  it('zieht die Ablösung einer bloß verträglichen Zeile vor, auch bei anderen Worten', () => {
    const relations = [rel('N1 löst ab V1'), rel('N1 vereinbar V2')]
    const previous: Topic[] = [
      ['V1', 'Grundtarif', 'Betrag'],
      ['V2', 'Premium'],
    ]
    expect(pairs([['N1', 'Basis']], previous, relations).changed).toEqual({ N1: 'V1' })
  })

  it('hält eine neue Zeile nicht für die Änderung einer Zeile, die selbst geändert wurde', () => {
    const relations = [rel('N1 vereinbar V1'), rel('N2 widerspricht V1')]
    const own: Topic[] = [
      ['N1', 'Enterprise'],
      ['N2', 'Basis'],
    ]
    for (const list of [own, [...own].reverse()]) {
      expect(pairs(list, [['V1', 'Basis']], relations)).toEqual({
        changed: { N2: 'V1' },
        missing: [],
      })
    }
  })

  it('trifft bei lauter neuen Zeiträumen die jeweils eigene Zeile, in jeder Reihenfolge', () => {
    const relations = ['N1', 'N2'].flatMap((n) =>
      ['V1', 'V2'].map((v) => rel(`${n} vereinbar ${v}`, 'vN')),
    )
    const own: Topic[] = [
      ['N2', 'Premium'],
      ['N1', 'Basis'],
    ]
    const previous: Topic[] = [
      ['V1', 'Basis'],
      ['V2', 'Premium'],
    ]
    for (const list of [own, [...own].reverse()]) {
      expect(pairs(list, previous, relations)).toEqual({
        changed: { N1: 'V1', N2: 'V2' },
        missing: [],
      })
    }
  })

  it('ordnet beiden Teilen eines aufgeteilten Werts den alten zu', () => {
    const relations = [rel('N1 vereinbar V1'), rel('N2 vereinbar V1')]
    expect(pairs(['N1', 'N2'], ['V1'], relations).changed).toEqual({ N1: 'V1', N2: 'V1' })
  })

  it('gibt zwei geänderten Aussagen möglichst verschiedene Vorgängerinnen', () => {
    const relations = ['N1', 'N2'].flatMap((n) => ['V1', 'V2'].map((v) => rel(`${n} löst ab ${v}`)))
    expect(pairs(['N1', 'N2'], ['V1', 'V2'], relations)).toEqual({
      changed: { N1: 'V1', N2: 'V2' },
      missing: [],
    })
  })
})

/**
 * Die Aussagen und ihre Relationen stehen hier von Hand, nach den Angaben der Paare: Was ein Modell
 * daraus macht, misst der Test nicht. Echt sind die Texte, ihre Zerlegung und die Übernahme.
 */
describe('Paare aus evals/diff', () => {
  const { pairs, documents } = loadDiffSet()
  const load = (path: string): SplitText => {
    const text = documents.get(path) ?? ''
    return { text, passages: splitPassages(text, path.endsWith('.md') ? 'md' : 'txt') }
  }

  it.each(pairs.map((pair) => [pair.id, pair] as const))('%s', (_, pair) => {
    const [old, now] = [load(pair.documents.old), load(pair.documents.new)]
    const entries = [
      ...pair.unchanged.map((u) => ({ ...u, type: 'gleich' as const })),
      ...pair.changes,
    ]
    const own: Topic[] = []
    const previous: (Topic & string[])[] = []
    const relations: Relation[] = []
    const missing = new Map<string, 'nein'>()
    const expected: unknown[] = []
    const places = entries.flatMap((entry, i) => {
      if (entry.type === 'neu') return []
      const start = old.text.indexOf(entry.old)
      expect(start).toBeGreaterThanOrEqual(0)
      return [{ id: `V${i}`, start, end: start + entry.old.length }]
    })
    const carried = [...carryOver(now, old, places).passages.values()].flat()
    for (const [i, entry] of entries.entries()) {
      const [v, n] = [`V${i}`, `N${i}`]
      if (entry.type !== 'neu') previous.push([v, entry.id, 'Regel'])
      const moved = carried.find((c) => c.claim.id === v)
      if (moved) {
        own.push([n, entry.id, 'Regel'])
        relations.push(rel(`${n} gleich ${v}`))
        // Übernommen wird nur, was laut Paar gleich geblieben ist.
        expect(entry.type).toBe('gleich')
      } else if (entry.type === 'entfallen') {
        missing.set(v, 'nein')
        expected.push(['entfallen', v, null])
      } else {
        own.push([n, entry.id, 'Regel'])
        if (entry.type === 'gleich') relations.push(rel(`${n} gleich ${v}`))
        if (entry.type === 'geändert') relations.push(rel(`${n} widerspricht ${v}`))
        if (entry.type === 'geändert') expected.push(['geändert', v, n])
        if (entry.type === 'neu') expected.push(['neu', null, n])
      }
    }
    const result = diff({ own, previous, relations, missing })
    expect(new Set(result)).toEqual(new Set(expected))
    expect(result).toHaveLength(pair.changes.length)
    if (pair.kind === 'layout' || pair.kind === 'tippfehler') expect(result).toEqual([])
    if (pair.kind === 'layout') expect(carried).toHaveLength(places.length)
  })
})
