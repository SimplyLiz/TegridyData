import { describe, expect, it } from 'vitest'
import { loadDiffSet } from '../../evals/diff/load.ts'
import type { SplitText, TextRange } from '../import/match.ts'
import { splitPassages } from '../passages/split.ts'
import { carryOver, moveConditions, sameConditions } from './carry.ts'
import type { Condition } from './extract.ts'

/** `running` sind die Kopf- und Fußzeilen, jede an allen Stellen. */
function split(text: string, running: string[] = []): SplitText {
  const ignored = running
    .flatMap((line) => [...text.matchAll(new RegExp(line, 'g'))])
    .map((m) => ({ start: m.index, end: m.index + m[0].length }))
    .sort((a, b) => a.start - b.start)
  return { text, passages: splitPassages(text, 'md'), ignored }
}

/** Stelle des Zitats, `nth` zählt die Fundstellen ab 0. */
function at(text: string, quote: string, nth = 0): TextRange & { quote: string } {
  let start = text.indexOf(quote)
  for (let i = 0; i < nth; i++) start = text.indexOf(quote, start + 1)
  if (start < 0) throw new Error(`„${quote}“ fehlt`)
  return { quote, start, end: start + quote.length }
}

/** Zitat → Wortlaut an der neuen Stelle. */
const carriedQuotes = (current: SplitText, previous: SplitText, claims: ReturnType<typeof at>[]) =>
  [...carryOver(current, previous, claims).passages.values()]
    .flat()
    .map(({ claim, start, end }) => [claim.quote, current.text.slice(start, end)])

const filler = (word: string) => `${`${word} `.repeat(120).trim()}.`

describe('carryOver', () => {
  it('rechnet die Stellen in den neuen Text um und lässt geänderte Passagen aus', () => {
    const old = split(
      `# Tarif\n\n## Preis\n\nDie Stunde kostet 54 €.\n\n## Frist\n\nZahlbar in 14 Tagen.`,
    )
    const now = split(
      `# Tarif\n\n## Preis\n\nDie Stunde kostet ab sofort 62 €.\n\n## Frist\n\nZahlbar in\n14 Tagen.`,
    )
    const claims = [at(old.text, '54 €'), at(old.text, 'Zahlbar in 14 Tagen.')]
    const result = carryOver(now, old, claims)
    expect(result.identical).toBe(false)
    expect(carriedQuotes(now, old, claims)).toEqual([
      ['Zahlbar in 14 Tagen.', 'Zahlbar in\n14 Tagen.'],
    ])
    const changed = now.passages.filter((p) => !result.passages.has(p.start))
    expect(changed.some((p) => now.text.slice(p.start, p.end).includes('62 €'))).toBe(true)
  })

  it('nimmt bei gleichem Zitat an zwei Stellen die Stelle der jeweiligen Passage', () => {
    const text = '## Neukunden\n\nDer Preis ist 54 €.\n\n## Händler\n\nDer Preis ist 54 €.'
    const old = split(text)
    const now = split(`Vorwort.\n\n${text}`)
    const claims = [at(old.text, '54 €'), at(old.text, '54 €', 1)]
    const moved = [...carryOver(now, old, claims).passages.values()].flat()
    expect(moved.map((c) => [claims.indexOf(c.claim), c.start])).toEqual([
      [0, at(now.text, '54 €').start],
      [1, at(now.text, '54 €', 1).start],
    ])
  })

  it('übernimmt nichts, wenn sich nur die Überschrift ändert', () => {
    const old = split('## Neukunden\n\nFünf Tage sind kostenlos.')
    const now = split('## Alle Kunden\n\nFünf Tage sind kostenlos.')
    expect(carriedQuotes(now, old, [at(old.text, 'Fünf Tage')])).toEqual([])
  })

  it('lässt eine Aussage fallen, deren Zitat es nicht mehr gibt', () => {
    const old = split('## A\n\nBleibt.\n\n## B\n\nEntfällt ganz.')
    const now = split('## A\n\nBleibt.')
    const claims = [at(old.text, 'Bleibt.'), at(old.text, 'Entfällt ganz.')]
    const result = carryOver(now, old, claims)
    expect(carriedQuotes(now, old, claims)).toEqual([['Bleibt.', 'Bleibt.']])
    expect(result.identical).toBe(false)
    expect(result.locate(at(old.text, 'Entfällt ganz.'))).toBeNull()
  })

  it('gibt eine Passage neu ans Modell, wenn ihre Grenze jetzt durch eine Aussage geht', () => {
    const [a, b, c] = [filler('eins'), filler('zwei'), filler('drei')]
    const old = split(`${a}\n\n${b}\n\n${c}`)
    const quote = old.text.slice(a.length - 10, a.length + 12)
    const now = split(`${a}\n\n${b}\n\n${c}`)
    const boundary = now.passages[0]?.end ?? 0
    const claim = { quote, start: boundary - 10, end: boundary + 12 }
    const { passages } = carryOver(now, old, [claim])
    expect(passages.has(now.passages[0]?.start ?? -1)).toBe(false)
    expect(passages.has(now.passages[1]?.start ?? -1)).toBe(false)
  })

  it('behält die Aussagen beider Stellen, wenn ein Abschnitt wortgleich zweimal vorkommt', () => {
    const text =
      '## Hinweis\n\nDas Netz ist aus.\n\n## Preis\n\n54 €.\n\n## Hinweis\n\nDas Netz ist aus.'
    const old = split(text)
    const claims = [at(text, 'Das Netz'), at(text, 'Netz ist aus', 1)]
    const { passages, identical } = carryOver(split(text), old, claims)
    const carried = [...passages.values()].flat()
    expect(identical).toBe(true)
    expect(new Set(carried.map((c) => c.claim))).toEqual(new Set(claims))
  })

  describe('mit Kopf- und Fußzeilen', () => {
    const page = (header: string, body: string) => `${header}\n${body}`
    const text = (header: string) =>
      `${page(header, filler('eins'))}\n\n${page(header, filler('zwei'))}`

    it('nimmt die Aussage aus der Kopfzeile einmal mit, solange sie dort steht', () => {
      const old = split(text('Norvelt, Preise netto'), ['Norvelt, Preise netto'])
      const claims = [at(old.text, 'Preise netto')]
      expect(carriedQuotes(old, old, claims)).toEqual([['Preise netto', 'Preise netto']])
      const now = split(text('Norvelt, Preise  brutto'), ['Norvelt, Preise  brutto'])
      const result = carryOver(now, old, claims)
      expect([...result.passages.values()].flat()).toEqual([])
      expect(result.passages.size).toBe(now.passages.length)
      expect(result.identical).toBe(false)
      expect(result.locate(at(old.text, 'Preise netto'))).toBeNull()
    })

    it('nimmt auch eine Aussage mit, die über zwei Kopfzeilen reicht', () => {
      const lines = ['Norvelt, Preise', 'netto ab 2026']
      const old = split(text(lines.join('\n')), lines)
      const now = split(`Vorwort.\n\n${old.text}`, lines)
      expect(carriedQuotes(now, old, [at(old.text, 'Preise\nnetto')])).toEqual([
        ['Preise\nnetto', 'Preise\nnetto'],
      ])
    })

    it('übergeht eine Aussage nicht still, die vom Text in die Fußzeile reicht', () => {
      const old = split('Es gilt der Preis\nStand 2026', ['Stand 2026'])
      const now = split('Es gilt der Preis\nStand 2027', ['Stand 2027'])
      const claim = at(old.text, 'der Preis\nStand 2026')
      expect(carryOver(now, old, [claim]).passages.size).toBe(0)
    })
  })

  describe('Paare aus evals/diff', () => {
    const { pairs, documents } = loadDiffSet()
    const load = (path: string): SplitText => {
      const text = documents.get(path) ?? ''
      return { text, passages: splitPassages(text, path.endsWith('.md') ? 'md' : 'txt') }
    }

    it('übernimmt beim Layout-Paar jede Aussage an ihrer neuen Stelle', () => {
      for (const pair of pairs.filter((p) => p.kind === 'layout')) {
        const [old, now] = [load(pair.documents.old), load(pair.documents.new)]
        const result = carryOver(
          now,
          old,
          pair.unchanged.map((u) => at(old.text, u.old)),
        )
        expect(result.identical).toBe(true)
        expect(result.passages.size).toBe(now.passages.length)
        expect([...result.passages.values()].flat().map(({ start, end }) => [start, end])).toEqual(
          pair.unchanged
            .map((u) => at(now.text, u.new))
            .map(({ start, end }) => [start, end])
            .sort(([a = 0], [b = 0]) => a - b),
        )
      }
    })

    it('übernimmt sonst nie eine geänderte oder entfallene Stelle', () => {
      for (const pair of pairs.filter((p) => p.kind !== 'layout')) {
        const [old, now] = [load(pair.documents.old), load(pair.documents.new)]
        const gone = [
          ...pair.changes.flatMap((c) => (c.type === 'neu' ? [] : [c.old])),
          ...pair.unchanged
            .filter((u) => ['tippfehler', 'umformuliert', 'dokumentstand'].includes(u.reason))
            .map((u) => u.old),
        ].map((quote) => at(old.text, quote))
        expect(gone.length).toBeGreaterThan(0)
        expect(carriedQuotes(now, old, gone), pair.id).toEqual([])
      }
    })
  })
})

describe('Bedingungen für das ganze Dokument', () => {
  const condition = (quote: string, start = 0): Condition => ({
    kind: 'geltungsbereich',
    quote,
    start,
    end: start + quote.length,
  })

  it('sind gleich trotz anderer Stelle, Reihenfolge und Umbrüche', () => {
    const [a, b] = [condition('nur für Österreich'), condition('gilt für Händler', 40)]
    expect(sameConditions([a, b], [condition('gilt für\nHändler', 3), a])).toBe(true)
    expect(sameConditions([], [])).toBe(true)
  })

  it('sperren die Übernahme, wenn eine anders lautet, fehlt, dazukommt oder die Art wechselt', () => {
    const a = condition('nur für Österreich')
    expect(sameConditions([a], [condition('nur für Deutschland')])).toBe(false)
    expect(sameConditions([a], [])).toBe(false)
    expect(sameConditions([a], [a, condition('ab 2027')])).toBe(false)
    expect(sameConditions([a], [{ ...a, kind: 'zeitraum' }])).toBe(false)
  })

  it('wandern an ihre neue Stelle mit dem neuen Wortlaut, sonst null', () => {
    const text = 'Stand 2027.\n\nGilt nur für\nÖsterreich.'
    const [moved] = moveConditions([condition('nur für Österreich')], text) ?? []
    expect(moved).toMatchObject({ start: 18, end: 36, quote: 'nur für\nÖsterreich' })
    expect(moveConditions([condition('Österreich'), condition('Schweiz')], text)).toBeNull()
  })
})
