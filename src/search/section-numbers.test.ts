import { describe, expect, it } from 'vitest'
import { numberedFirst } from './section-numbers.ts'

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
  ])('%j ist nicht der Anfang von %s', (text, number) => {
    const inside = 'Nur im Pfad'
    const path = [`${number.replace(/Nummer |Punkt /, '')} Titel`]
    expect(order(`Was steht in ${number}?`, [text], [inside, path])).toEqual([inside, text])
  })

  it.each([
    ['## 4.1.3 Reisekosten', 'Was steht in 4.1.3?'],
    ['13. Verfall von Ansprüchen', 'Was steht in Punkt 13 des Vertrags?'],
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
