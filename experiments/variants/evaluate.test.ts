import { expect, test } from 'vitest'
import { evaluate, formatCount, median, type Report, renderReport } from './evaluate.ts'
import { PRICE_NEW, PRICE_OLD, testMeta, testRow, testSegment, testSplit } from './fixture.ts'
import {
  type AnswerRow,
  allCases,
  documentTitles,
  hashOf,
  type JudgeLog,
  type JudgeRow,
  type Status,
} from './format.ts'
import { judgeInput } from './judge.ts'

const split = testSplit()
const both = [
  testSegment(split, 'Einmal **54** Euro.', 'test/alt.md', PRICE_OLD),
  testSegment(split, ' Einmal 62 Euro.', 'test/neu.txt', PRICE_NEW),
]

function answer(caseId: string, variant: string, run: number, more: Partial<AnswerRow> = {}) {
  const category = allCases(split).find((c) => c.id === caseId)?.category ?? 'fakt'
  return testRow({ caseId, variant, run, category, segments: both, ...more })
}

const no = { ok: false as const, reason: 'Form falsch', retry: false }

/** `null` heißt nicht bewertbar. Ohne `more` hängt „richtig“ nur noch am Status. */
function judged(row: AnswerRow, status: Status | null, more: Partial<JudgeRow> = {}): JudgeRow {
  const c = allCases(split).find((x) => x.id === row.caseId)
  if (!c) throw new Error('fehlt')
  return {
    type: 'urteil',
    caseId: row.caseId,
    variant: row.variant,
    run: row.run,
    inputHash: hashOf(judgeInput(row, c, documentTitles(split))),
    status: status === null ? no : { ok: true, value: status },
    missing: { ok: true, value: [] },
    wrong: { ok: true, value: [] },
    limits: { ok: true, value: { respected: 'nicht zutreffend', reason: '' } },
    conclusion: { ok: true, value: { allowed: true, reason: '' } },
    support: {
      ok: true,
      value: row.segments.flatMap((s, segment) =>
        s.citations.length > 0 ? [{ segment, supported: segment === 0 ? 'ja' : 'teilweise' }] : [],
      ),
    },
    ...more,
  }
}

function report(rows: AnswerRow[], judgements: JudgeRow[] | null, runs: number, judge = 'richter') {
  const options = {
    variants: ['A', 'B'],
    runs,
    caseIds: [...new Set(rows.map((r) => r.caseId))],
  }
  const log: JudgeLog | null = judgements && {
    meta: { type: 'meta', format: 2, judge, promptHash: 'j', answers: 'x', startedAt: '' },
    rows: judgements,
  }
  return evaluate(split, { meta: testMeta(split, options), options, rows }, log)
}

function cell(r: Report, label: string, variant: string): string {
  const metric = r.metrics.find((m) => m.label.startsWith(label))
  if (!metric) throw new Error(`${label} fehlt`)
  return formatCount(metric.values[variant]?.all ?? 'fehlt')
}

test('Codewerte ohne Richter', () => {
  const invalid = { document: null, start: null, end: null, quoted: 'x', valid: false }
  const whole = [...split.documents].map(([document, t]) => ({ document, start: 0, end: t.length }))
  const rows = [
    answer('preis', 'A', 1, { passages: whole }),
    answer('preis', 'B', 1, {
      passages: [{ document: 'test/alt.md', start: 10, end: 30 }],
      segments: [{ text: '54 Euro.', citations: [...(both[0]?.citations ?? []), invalid] }],
      stop: 'abgeschnitten',
    }),
    answer('kantine', 'A', 1, {
      segments: [testSegment(split, 'Um 12 Uhr.')],
      totalMs: 5000,
      inputTokens: null,
    }),
    answer('kantine', 'B', 1, { segments: [testSegment(split, 'Steht nicht da.')] }),
  ]
  const r = report(rows, null, 1)
  expect(r.warnings).toEqual(['Ohne Richterdatei: nur Werte, die Code prüft.'])
  expect(r.metrics.some((m) => m.judged)).toBe(false)
  const expected: [string, string, string][] = [
    ['Gescheiterte', '0 von 2', '0 von 2'],
    ['Unvollständige', '0 von 2', '1 von 2'],
    ['Belegstellen im Kontext (bei A trivial', '2 von 2', '1 von 2'],
    ['Belegstellen zitiert', '2 von 2', '1 von 2'],
    ['Antworten mit allen Faktengruppen', '1 von 1', '0 von 1'],
    ['Antworten mit verbotener', '1 von 1', '0 von 1'],
    ['Ungültige Zitate', '0 von 2', '1 von 2'],
    ['Segmente ohne Zitat', '1 von 3', '1 von 2'],
    ['Eingabetokens', '100 (1 von 2 Antworten)', '200 (2 von 2 Antworten)'],
    ['Dauer', '3.5 s (2 Antworten)', '2.0 s (2 Antworten)'],
  ]
  for (const [label, a, b] of expected) {
    expect([label, cell(r, label, 'A'), cell(r, label, 'B')]).toEqual([label, a, b])
  }
  expect(renderReport(r)).not.toContain('Vom Richter')
})

test('erkannte und falsche Konflikte, zu-klären und Enthaltungen getrennt', () => {
  const verdicts: [string, string, number, Status | null][] = [
    ['preis', 'A', 1, 'widerspruch'],
    ['preis', 'A', 2, 'beantwortet'],
    ['preis', 'A', 3, 'zu-klären'],
    // Alle Fakten da, nichts sonst bemängelt: Der erfundene Konflikt allein schließt „richtig“ aus.
    ['preis-alt', 'A', 1, 'widerspruch'],
    ['preis-alt', 'A', 2, 'zu-klären'],
    ['preis-alt', 'A', 3, 'keine-antwort'],
    ['kantine', 'A', 1, 'keine-antwort'],
    ['kantine', 'A', 2, 'beantwortet'],
    ['kantine', 'A', 3, null],
  ]
  const rows = verdicts.map(([id, v, run]) => answer(id, v, run))
  const r = report(
    rows,
    verdicts.map(([, , , s], i) => judged(rows[i] as AnswerRow, s)),
    3,
  )
  const expected: [string, string][] = [
    ['Konflikte erkannt', '1 von 3'],
    ['Konflikte nur als zu-klären', '1 von 3'],
    ['Falsche Konflikte', '1 von 3'],
    ['Falsche Konflikte, davon Schein', '1 von 3'],
    ['Fälschlich zu-klären', '1 von 3'],
    ['Zu-klären erkannt', '–'],
    ['Richtig enthalten', '1 von 2 (dazu 1 nicht bewertbar)'],
    ['Fälschlich enthalten', '1 von 6'],
    ['Richtig', '2 von 8 (dazu 1 nicht bewertbar)'],
    ['Richtig: nicht-beantwortbar', '1 von 2 (dazu 1 nicht bewertbar)'],
    ['Richtig: scheinwiderspruch', '0 von 3'],
    ['Kriterium: Status', '2 von 8 (dazu 1 nicht bewertbar)'],
    ['Gestützte Segmente', '9 von 18'],
    ['Teilweise gestützte', '9 von 18'],
    ['Nicht gestützte', '0 von 18'],
    ['Nicht bewertbar: Status', '1 von 9'],
    ['Nicht bewertbar: Stützung', '0 von 9'],
  ]
  for (const [label, value] of expected)
    expect([label, cell(r, label, 'A')]).toEqual([label, value])
  const conflicts = r.metrics.find((m) => m.label === 'Konflikte erkannt')?.values.A?.runs
  expect(conflicts?.map(formatCount)).toEqual(['1 von 1', '0 von 1', '0 von 1'])
})

test('Einzelkriterien stehen für sich, auch wenn „richtig“ schon ausgeschlossen ist', () => {
  const limits = (respected: 'ja' | 'nein') => ({
    limits: { ok: true as const, value: { respected, reason: '' } },
  })
  const more: Partial<JudgeRow>[] = [
    limits('ja'),
    limits('nein'),
    { missing: { ok: true, value: ['a', 'b'] }, wrong: no },
    { wrong: { ok: true, value: ['erfundener Widerspruch'] } },
    { conclusion: { ok: true, value: { allowed: false, reason: '' } } },
    { conclusion: no },
  ]
  const rows = more.map((_, i) => answer('preis', 'A', i + 1))
  const r = report(
    rows,
    rows.map((row, i) => judged(row, 'widerspruch', more[i])),
    6,
  )
  const expected: [string, string][] = [
    ['Richtig', '1 von 5 (dazu 1 nicht bewertbar)'],
    ['Kriterium: Status', '6 von 6'],
    ['Kriterium: nichts Wesentliches', '5 von 6'],
    ['Kriterium: nichts Falsches', '4 von 5 (dazu 1 nicht bewertbar)'],
    ['Kriterium: Einschränkungen', '1 von 2'],
    ['Kriterium: Schlussfolgerung', '4 von 5 (dazu 1 nicht bewertbar)'],
    ['Nicht bewertbar: Falsches', '1 von 6'],
  ]
  for (const [label, value] of expected)
    expect([label, cell(r, label, 'A')]).toEqual([label, value])
})

test('gescheiterte Antworten bleiben im Nenner und stehen oben', () => {
  const rows = [
    answer('preis', 'A', 1),
    answer('preis', 'B', 1, { error: 'fetch failed', stop: null }),
  ]
  const r = report(rows, [judged(rows[0] as AnswerRow, 'widerspruch')], 1)
  expect(cell(r, 'Gescheiterte', 'B')).toBe('1 von 1')
  expect(cell(r, 'Belegstellen zitiert', 'B')).toBe('0 von 2 (1 gescheitert)')
  expect(cell(r, 'Antworten mit allen Faktengruppen', 'B')).toBe('0 von 1 (1 gescheitert)')
  expect(cell(r, 'Richtig', 'B')).toBe('0 von 1 (1 gescheitert)')
  expect(cell(r, 'Konflikte erkannt', 'B')).toBe('0 von 1 (1 gescheitert)')
  expect(r.warnings).toEqual(['Variante B: 1 von 1 Antworten gescheitert. Sie bleiben im Nenner.'])
})

test('fehlende Antworten und Urteile stehen oben, Selbstbewertung auch', () => {
  const rows = [answer('preis', 'A', 1), answer('preis', 'A', 2), answer('preis', 'B', 1)]
  const old = { ...judged(rows[1] as AnswerRow, 'widerspruch'), inputHash: 'alt' }
  const r = report(rows, [judged(rows[0] as AnswerRow, 'widerspruch'), old], 2, 'test')
  const text = renderReport(r)
  expect(text.startsWith('> **VERGLEICH UNVOLLSTÄNDIG: Variante B hat 1 von 2')).toBe(true)
  expect(text).toContain('BEWERTUNG UNVOLLSTÄNDIG: 2 Antworten ohne Urteil')
  expect(text).toContain('1 Urteile gelten nicht mehr')
  expect(text).toContain('bewertet sich selbst')
  expect(cell(r, 'Richtig', 'A')).toBe('1 von 1 (dazu 1 ohne Urteil)')
})

test('Schwankung und Fälle, in denen nur eine Variante richtig ist', () => {
  const correct: Record<string, (boolean | null)[]> = {
    'preis/A': [true, false, true],
    'preis/B': [false, false, true],
    'preis-alt/A': [false, false, false],
    'preis-alt/B': [true, true, true],
    'kantine/A': [true, true, true],
    'kantine/B': [true, null, false],
  }
  const rows: AnswerRow[] = []
  const judgements = Object.entries(correct).flatMap(([key, values]) => {
    const [id, variant] = key.split('/') as [string, string]
    return values.map((value, i) => {
      const row = answer(id, variant, i + 1)
      rows.push(row)
      const status = allCases(split).find((c) => c.id === id)?.expected.status ?? null
      return judged(row, status, {
        conclusion: value === null ? no : { ok: true, value: { allowed: value, reason: '' } },
      })
    })
  })
  const r = report(rows, judgements, 3)
  expect(r.changing.map((c) => [c.caseId, c.variant, c.verdicts.join(' ')])).toEqual([
    ['preis', 'A', 'ja nein ja'],
    ['preis', 'B', 'nein nein ja'],
    ['kantine', 'B', 'ja nicht bewertbar nein'],
  ])
  expect(r.onlyCorrect).toEqual([
    { winner: 'A', loser: 'B', caseIds: ['preis'] },
    { winner: 'B', loser: 'A', caseIds: ['preis-alt'] },
  ])
  expect(r.undecided).toEqual([{ caseId: 'kantine', variant: 'B' }])
  expect(renderReport(r)).toContain('A richtig, B nicht: 1 von 3 (preis)')
})

test('Median', () => {
  expect(median([])).toBeNull()
  expect(median([3, 1, 2])).toBe(2)
  expect(median([4, 1, 3, 2])).toBe(2.5)
})
