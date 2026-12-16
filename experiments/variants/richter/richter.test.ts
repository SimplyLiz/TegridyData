import { describe, expect, it } from 'vitest'
import type { Judge, JudgeInput } from '../judge.ts'
import { derive, judgeOne, type Point, segmentSupport } from './richter.ts'
import {
  arithmeticHints,
  containsQuote,
  numbersWithoutQuote,
  safeQuotes,
  sentences,
} from './text.ts'

describe('Text', () => {
  it('trennt Sätze, aber nicht an Datum und Abkürzung', () => {
    expect(
      sentences('Die Mail vom 21. April gilt. Sie nennt z. B. drei Tage.\n\n**Neu:** Ja.'),
    ).toEqual(['Die Mail vom 21. April gilt.', 'Sie nennt z. B. drei Tage.', '**Neu:** Ja.'])
  })
  it('findet Zitate trotz Auszeichnung und Anführungszeichen, aber nichts Kurzes', () => {
    const source = ['**Stand:** 3. Mai\nDer Wert „A“ gilt für alle Geräte.']
    expect(containsQuote(source, 'Der Wert "A" gilt … alle Geräte')).toBe(true)
    expect(containsQuote(source, 'Der Wert B gilt')).toBe(false)
    expect(containsQuote(source, 'Wert')).toBe(false)
    expect(containsQuote(source, '')).toBe(false)
  })
  it('vergleicht Zahlen unabhängig von der Schreibweise', () => {
    expect(numbersWithoutQuote('1.200 € ab 2 Geräten', ['1200,00 € ab zwei Geräten'])).toEqual([])
    expect(numbersWithoutQuote('am 3.5.2026', ['Datum: 3. Mai 2026'])).toEqual([])
    expect(numbersWithoutQuote('13 Tage', ['3 Tage'])).toEqual(['13'])
  })
  it('rechnet Aufschlag und Abschlag nach und erfindet keinen Zusammenhang', () => {
    expect(arithmeticHints('100 € netto, 107 € mit 7 %')).toEqual([
      '100,00 € plus 7 % sind 107,00 €.',
    ])
    expect(arithmeticHints('100 € abzüglich 10 % sind 90 €')).toEqual([
      '100,00 € minus 10 % sind 90,00 €.',
    ])
    expect(arithmeticHints('100 €, 108 €, 7 %')).toEqual([])
  })
  it('ersetzt Anführungszeichen, die JSON zerbrechen', () => {
    expect(safeQuotes('„Kurs" x')).toBe('„Kurs” x')
  })
})

const points: Point[] = [
  { angabe: 'Wert 5', rolle: 'kern' },
  { angabe: 'nur werktags', rolle: 'bedingung' },
  { angabe: 'laut Brief', rolle: 'beiwerk' },
]
const ok = <T>(value: T) => ({ ok: true as const, value })
const covered = (...list: ('genannt' | 'abweichend' | 'fehlt' | 'unsicher')[]) =>
  ok(list.map((urteil, i) => ({ nr: i + 1, stelle: '', urteil })))
const claim = (
  teil: 'kern' | 'zusatz',
  urteil: 'belegt' | 'widerlegt' | 'nicht-belegt' | 'unsicher',
) => ok([{ nr: 1, teil, urteil, satz: 'Satz', grund: 'Grund', beleg: 'Beleg' }])
const status = ok('beantwortet' as const)

describe('Ableitung', () => {
  it('verzeiht fehlendes Beiwerk, aber keine fehlende Bedingung', () => {
    const all = derive(
      points,
      { status, coverage: covered('genannt', 'genannt', 'fehlt'), claims: claim('kern', 'belegt') },
      'beantwortet',
    )
    expect(all).toMatchObject({
      missing: ok([]),
      core: ok(true),
      conclusion: ok({ allowed: true }),
    })
    const without = derive(
      points,
      { status, coverage: covered('genannt', 'fehlt', 'fehlt'), claims: claim('kern', 'belegt') },
      'beantwortet',
    )
    expect(without.limits).toMatchObject(ok({ respected: 'nein' }))
    expect(without.core).toEqual(ok(false))
  })
  it('trennt falschen Zusatz von falschem Kern', () => {
    const coverage = covered('genannt', 'genannt', 'genannt')
    const extra = derive(
      points,
      { status, coverage, claims: claim('zusatz', 'widerlegt') },
      'beantwortet',
    )
    expect(extra.wrong).toMatchObject({ ok: true, value: [expect.stringContaining('Satz')] })
    expect(extra.core).toEqual(ok(true))
    const core = derive(
      points,
      { status, coverage, claims: claim('kern', 'widerlegt') },
      'beantwortet',
    )
    expect(core.core).toEqual(ok(false))
  })
  it('macht aus Unsicherheit kein Urteil', () => {
    const open = derive(
      points,
      {
        status,
        coverage: covered('unsicher', 'genannt', 'fehlt'),
        claims: claim('kern', 'unsicher'),
      },
      'beantwortet',
    )
    expect(open.missing).toMatchObject({ ok: false, retry: false })
    expect(open.wrong).toMatchObject({ ok: false, retry: false })
    expect(open.core).toMatchObject({ ok: false })
  })
  it('nicht belegt heißt nicht falsch', () => {
    const coverage = covered('genannt', 'genannt', 'genannt')
    const extra = derive(
      points,
      { status, coverage, claims: claim('zusatz', 'nicht-belegt') },
      'beantwortet',
    )
    expect(extra).toMatchObject({ wrong: ok([]), core: ok(true) })
  })
})

const input: JudgeInput = {
  question: 'Frage?',
  target: 'Der Wert ist 5.',
  text: 'Der Wert ist 5. Er gilt seit 2020.',
  segments: [
    {
      text: 'Der Wert ist 5. Er gilt seit 2020.',
      cited: true,
      quotes: [{ title: 'Blatt', quoted: 'Wert: 5' }],
    },
  ],
}

describe('judgeOne', () => {
  const run = (claims: object[]) => {
    const judge: Judge = {
      name: 'test',
      async complete({ form }) {
        const out: Record<string, object> = {
          status: { status: 'beantwortet' },
          abdeckung: { angaben: [{ nr: 1, stelle: 'Wert ist 5', urteil: 'genannt' }] },
          behauptungen: { saetze: claims },
          stuetzung: {
            saetze: [1, 2].map((nr) => ({ nr, art: 'sache', unbelegt: '', urteil: 'ja' })),
          },
        }
        return JSON.stringify(out[form.name])
      },
    }
    const context = {
      points: [{ angabe: 'Wert 5', rolle: 'kern' as const }],
      expected: 'beantwortet' as const,
      documents: [['Blatt', 'Wert: 5. Er gilt seit 2021.']] as [string, string][],
    }
    return judgeOne(judge, input, context, new AbortController().signal)
  }
  const first = { nr: 1, teil: 'kern', beleg: 'Wert: 5', grund: '', urteil: 'belegt' }
  const second = { nr: 2, teil: 'zusatz', grund: 'Jahr', urteil: 'widerlegt' }

  it('nimmt „widerlegt“ nur mit auffindbarer Stelle an', async () => {
    const real = await run([first, { ...second, beleg: 'Er gilt seit 2021' }])
    expect(real.wrong).toMatchObject({ ok: true, value: [expect.any(String)] })
    const invented = await run([first, { ...second, beleg: 'Er gilt seit 1999' }])
    expect(invented.wrong).toMatchObject({ ok: false, reason: expect.stringContaining('unsicher') })
  })
  it('senkt die Stützung, wenn eine Zahl im Zitat fehlt', async () => {
    const row = await run([first, { ...second, beleg: 'Er gilt seit 2021' }])
    expect(row.support).toEqual(ok([{ segment: 0, supported: 'teilweise' }]))
  })
  it('verlangt jeden Satz genau einmal', async () => {
    const row = await run([first])
    expect(row.wrong).toMatchObject({ ok: false, reason: expect.stringContaining('Form falsch') })
  })
})

it('Abschnitt ohne gültiges Zitat ist nicht gestützt', () => {
  const invalid = { ...input, segments: [{ text: 'A.', cited: true, quotes: [] }] }
  expect(segmentSupport([], invalid)).toEqual(ok([{ segment: 0, supported: 'nein' }]))
})
