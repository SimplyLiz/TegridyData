import { describe, expect, it } from 'vitest'
import { askedSections, MAX_SECTION_PASSAGES, numberedFirst } from './section-numbers.ts'

type Hit = [text: string, headings?: string[]]
const order = (question: string, ...hits: Hit[]) =>
  numberedFirst(question, hits, ([text, headings = []]) => ({ headings, text })).map(([t]) => t)

describe('numberedFirst', () => {
  it('stellt den Abschnitt vor Erwähnung, Inhaltsverzeichnis und Rest', () => {
    const rest = 'Was dort steht, gilt.'
    const contents = '§ 7 Rufbereitschaft ........ 10\n§ 8 Reisen ........ 11'
    const mention = 'Der Ersatz nach § 7 gilt auch hier.'
    const section = 'Wird aufgerundet.\n\n§ 7 Rufbereitschaft\n\n(1) Sie liegt vor, wenn …'
    const all: Hit[] = [[rest], [mention], [contents], [section]]
    for (const question of ['Was steht in § 7?', 'Was sagt §7?', 'Was regelt Paragraf 7?'])
      expect(order(question, ...all)).toEqual([section, mention, contents, rest])
  })

  it.each([
    ['§ 70 Anderes', '§ 7'],
    ['§ 7a Anderes', '§ 7'],
    ['§ 7 des Patentgesetzes gilt.', '§ 7'],
    ['§ 7 Abs. 2 gilt.', '§ 7'],
    ['Sinn des\n§ 7 Patentgesetz', '§ 7'],
    ['## 4.1.3 Reisekosten', 'Nummer 4.1'],
    ['4.1.3\tReisekosten\t5', 'Nummer 4.1.3'],
    ['13. und 14. Monatsgehalt', 'Punkt 13'],
    ['13.2 Haftpflicht', 'Punkt 13'],
    ['13 Tage nach Zugang endet die Frist.', 'Punkt 13'],
  ])('%j ist nicht der Anfang von %s', (text, number) => {
    const inside = 'Nur im Pfad'
    const path = [`${number.replace(/Nummer |Punkt /, '')} Titel`]
    expect(order(`Was steht in ${number}?`, [text], [inside, path])).toEqual([inside, text])
  })

  it.each([
    ['## 4.1.3 Reisekosten', 'Was steht in 4.1.3?'],
    ['13. Verfall von Ansprüchen', 'Was steht in Punkt 13 des Vertrags?'],
    ['13 Weitere Regelungen', 'Was steht in Punkt 13?'],
    ['# 13 Weitere Regelungen', 'Und Abschnitt 13?'],
    ['§ 7a Homeoffice', 'Was steht in § 7a?'],
    ['§ 7\nRufbereitschaft', 'Was steht in § 7?'],
    ['§ 7. (1) Die Frist beträgt …', 'Was steht in § 7?'],
  ])('%j kommt bei „%s“ nach vorn', (text, question) => {
    expect(order(question, ['Rest'], ['Nur im Pfad', ['Anderes']], [text])[0]).toBe(text)
  })

  it('ändert ohne Abschnittsnummer nichts', () => {
    const hits: Hit[] = [['b'], ['14. Tag'], ['14 Titel']]
    for (const question of ['Gilt das 14 Tage lang?', 'Was kostet KZ-12?', ''])
      expect(order(question, ...hits)).toEqual(['b', '14. Tag', '14 Titel'])
  })
})

/** Jedes Dokument eine Liste von Passagen, `ranked` ist die Dokumentreihenfolge. */
function sections(question: string, ...documents: string[][]) {
  const passages = documents.flatMap((texts, d) =>
    texts.map((text, i) => ({ documentTextId: `d${d}`, start: i, headings: [], text })),
  )
  return askedSections(question, passages, [...passages].reverse(), (p) => p.text).map(
    (p) => p.text,
  )
}

describe('askedSections', () => {
  it('reicht vom Anfang des Abschnitts bis zum nächsten', () => {
    const before = '§ 7 Titel ..... 3'
    const first = 'Ende von 6.\n\n§ 7 Titel\n\n(1) Eins.'
    const middle = '(2) Nach § 8 gilt nichts.\n\n1. Punkt'
    const last = '(3) Drei.\n\n§ 8 Titel'
    expect(sections('Was steht in § 7?', [before, first, middle, last, 'Rest'])).toEqual([
      first,
      middle,
      last,
    ])
    expect(sections('Was steht in § 7?', [first, middle, '§ 8 Titel'])).toEqual([first, middle])
    expect(sections('Was steht in § 7?', ['§ 7 A\n\n§ 8 B', 'Rest'])).toEqual(['§ 7 A\n\n§ 8 B'])
  })

  it.each(['## 4.1.4 X', '## 4.2 X', '# 5 X', '5. X'])('4.1.3 endet vor %j', (next) => {
    const texts = ['### 4.1.3 A', 'b', '4.1.3.1 C', '5 Tage nach Zugang gilt das.']
    expect(sections('Was steht in 4.1.3?', [...texts, next, 'Rest'])).toEqual(texts)
  })

  it('teilt die Plätze zwischen Dokumenten und begrenzt sie', () => {
    const long = (name: string) => [`§ 7 ${name}`, ...Array.from({ length: 20 }, () => name)]
    expect(sections('Was steht in § 7?', long('A'))).toHaveLength(MAX_SECTION_PASSAGES)
    const both = sections('Was steht in § 7?', long('A'), long('B'))
    expect(both.filter((t) => t.includes('A'))).toHaveLength(MAX_SECTION_PASSAGES / 2)
    expect(both.filter((t) => t.includes('B'))).toHaveLength(MAX_SECTION_PASSAGES / 2)
  })

  it('findet dieselbe Nummer auch zweimal im selben Dokument', () => {
    const texts = ['§ 10 A', 'a', '§ 11 B', 'Anhang', '§ 10. (1) C', 'c', '§ 11. (1) D']
    const found = sections('Was steht in § 10?', texts)
    expect([...found].sort()).toEqual(['a', 'c', '§ 10 A', '§ 10. (1) C'])
  })

  it('liefert ohne Nummer oder ohne solchen Abschnitt nichts', () => {
    expect(sections('Was kostet das?', ['§ 7 A'])).toEqual([])
    expect(sections('Was steht in § 9?', ['§ 7 A', 'Siehe § 9.'])).toEqual([])
  })
})
