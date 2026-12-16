import { expect, it } from 'vitest'
import { splitPassages } from '../passages/split.ts'
import type { TextBox } from '../shared/api.ts'
import { alignPassages, matchPassages } from './match.ts'
import { runningLines } from './running-lines.ts'

/** Seiten mit Leerzeile dazwischen, je Zeile eine Box wie aus dem PDF. */
function pdf(pages: string[]) {
  const text = pages.join('\n\n')
  const boxes: TextBox[] = []
  let at = 0
  for (const [i, page] of pages.entries()) {
    for (const line of page.matchAll(/[^\n]+/g)) {
      const start = at + line.index
      const end = start + line[0].length
      boxes.push({ page: i + 1, start, end, x: 0, y: 0, width: 1, height: 1 })
    }
    at += page.length + 2
  }
  const ignored = runningLines(text, boxes)
  return {
    text,
    ignored,
    passages: splitPassages(text, 'pdf'),
    running: ignored.map(({ start, end }) => text.slice(start, end)),
  }
}

const policy = (version: string, price = '54') =>
  pdf([
    `NOVARA PR ${version}\n\nPreisrichtlinie\n\n§ 1 Preise\n\nEnterprise kostet ${price} Euro netto.\n\nNovara GmbH | 1 / 2`,
    `NOVARA PR ${version}\n\nPreisrichtlinie\n\n§ 2 Rabatte\n\nRabatte brauchen eine Freigabe.\n\nNovara GmbH | 2 / 2`,
  ])

it('erkennt Kopf- und Fußzeilen samt Seitenzahl, aber keinen Inhalt', () => {
  expect(policy('v1.0').running).toEqual([
    'NOVARA PR v1.0',
    'Preisrichtlinie',
    'Novara GmbH | 1 / 2',
    'NOVARA PR v1.0',
    'Preisrichtlinie',
    'Novara GmbH | 2 / 2',
  ])
  expect(pdf(['Nur\n\neine Seite']).running).toEqual([])
  expect(pdf(['Preis 54 €\n\nEins', 'Preis 62 €\n\nZwei']).running).toEqual([])
  expect(runningLines('Ohne Seiten\n\nOhne Seiten', [])).toEqual([])
})

it('eine geänderte Kopfzeile ändert keine Passage, ein geänderter Preis schon', () => {
  const [v1, v11, v2] = [policy('v1.0'), policy('v1.1'), policy('v2.0', '62')]
  expect(matchPassages(v11, v1)).not.toContain(null)
  expect(matchPassages(v2, v1)).toContain(null)
})

it('überträgt Stellen hinter einer längeren Kopfzeile, auch in anderer Unicode-Form', () => {
  const before = policy('v1.0', 'fünf')
  const after = policy('v1.1 (Entwurf)', 'fünf'.normalize('NFD'))
  const quote = 'kostet fünf Euro'
  const start = before.text.indexOf(quote)
  const moved = alignPassages(after, before)
    .map((match) => match?.locate({ start, end: start + quote.length }))
    .find((range) => range)
  expect(after.text.slice(moved?.start, moved?.end)).toBe(quote.normalize('NFD'))
})
