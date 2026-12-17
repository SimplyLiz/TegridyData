import { describe, expect, it } from 'vitest'
import { locateQuote, QuoteTagParser } from './quote-tags.ts'

const passages = [
  { title: 'A', headings: [], text: 'Der Urlaub beträgt\n30 Tage. Das gilt „ab 2026“.' },
  { title: 'B', headings: [], text: 'Zuschlag (Nacht): 25 %.' },
]

function run(text: string, size: number) {
  const parser = new QuoteTagParser(passages)
  const events = []
  for (let i = 0; i < text.length; i += size) events.push(...parser.push(text.slice(i, i + size)))
  events.push(...parser.end())
  const joined: typeof events = []
  for (const e of events) {
    const last = joined.at(-1)
    if (e.type === 'text' && last?.type === 'text') last.text += e.text
    else joined.push({ ...e })
  }
  return { events: joined, matches: parser.matches }
}

describe('locateQuote', () => {
  it('findet wörtliche Zitate', () => {
    expect(locateQuote('ab cd', 'cd')).toEqual({ match: 'exakt', start: 3, end: 5, quoted: 'cd' })
  })
  it('gleicht Leerraum und Anführungszeichen an und gibt den Wortlaut der Passage zurück', () => {
    const text = passages[0]?.text ?? ''
    const found = locateQuote(text, 'beträgt 30 Tage. Das gilt "ab 2026".')
    expect(found.match).toBe('angeglichen')
    expect(text.slice(found.start, found.end)).toBe(found.quoted)
    expect(found.quoted).toContain('„ab 2026“')
  })
  it.each(['30 Werktage', 'Der Urlaub … 30 Tage', 'der Urlaub', ''])('lehnt „%s“ ab', (quote) => {
    expect(locateQuote(passages[0]?.text ?? '', quote).match).toBe('ungültig')
  })
})

describe('QuoteTagParser', () => {
  it.each([1, 2, 7, 1000])('liefert bei Stückgröße %i dieselben Ereignisse', (size) => {
    const text =
      'Es sind 30 Tage.<zitat nr="1">30 Tage</zitat> <zitat nr="2">(Nacht): 25 %</zitat>\n\nEnde <b> 3 < 4.'
    expect(run(text, size)).toEqual({
      events: [
        { type: 'text', text: 'Es sind 30 Tage.' },
        { type: 'citation', passage: 0, start: 19, end: 26, quoted: '30 Tage' },
        { type: 'citation', passage: 1, start: 9, end: 22, quoted: '(Nacht): 25 %' },
        { type: 'segment_end' },
        { type: 'text', text: '\n\nEnde <b> 3 < 4.' },
      ],
      matches: ['exakt', 'exakt'],
    })
  })
  it('findet ein Zitat mit falscher Nummer nur, wenn genau eine andere Passage passt', () => {
    expect(run('a<zitat nr="1">Zuschlag</zitat>', 5)).toMatchObject({
      events: [{}, { passage: 1, start: 0, end: 8 }, {}],
      matches: ['andere Passage'],
    })
    const twice = new QuoteTagParser([...passages, ...passages.slice(1)])
    twice.push('a<zitat nr="1">Zuschlag</zitat>')
    expect(twice.matches).toEqual(['ungültig'])
  })
  it('nimmt bei wortgleichen Sätzen in mehreren Dokumenten die Passage aus dem genannten Dokument', () => {
    const clause = 'Eine Aufhebung bedarf einer ausdrücklichen Entscheidung.'
    const parser = new QuoteTagParser([
      { title: '03', headings: [], text: 'Preis 54 Euro.' },
      { title: '03', headings: [], text: clause },
      { title: '04', headings: [], text: 'Preis 62 Euro.' },
      { title: '04', headings: [], text: clause },
    ])
    const events = [
      ...parser.push(`a<zitat nr="1">${clause}</zitat><zitat nr="3">${clause}</zitat>`),
      ...parser.end(),
    ]
    expect(events.filter((e) => e.type === 'citation').map((e) => e.passage)).toEqual([1, 3])
    expect(parser.matches).toEqual(['andere Passage', 'andere Passage'])
  })
  it('nimmt auch ein schließendes Tag mit Nummer, ohne den Text danach zu verschlucken', () => {
    const { events, matches } = run('a<zitat nr="1">30 Tage</zitat nr="1"> Danach.', 4)
    expect(matches).toEqual(['exakt'])
    expect(events.at(-1)).toEqual({ type: 'text', text: ' Danach.' })
  })
  it('meldet unbekannte Passagen und offene Zitate als ungültig', () => {
    expect(run('a<zitat nr="9">x</zitat>', 3).matches).toEqual(['ungültig'])
    expect(run('a<zitat nr="1">30 Tage', 3).matches).toEqual(['ungültig'])
  })
})
