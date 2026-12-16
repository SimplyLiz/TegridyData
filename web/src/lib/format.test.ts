import { expect, it } from 'vitest'
import { formatPages, formatRecent, scopeText } from './format.ts'

it('fasst Seitennummern zusammen', () => {
  expect(formatPages([])).toBe('')
  expect(formatPages([3])).toBe('3')
  expect(formatPages([7, 5, 3, 6])).toBe('3, 5–7')
  expect(formatPages([1, 2, 9, 10, 11, 12])).toBe('1, 2, 9–12')
})

it('kürzt Zeitpunkte, je näher sie liegen', () => {
  const now = new Date(2026, 0, 1, 12, 0)
  const at = (...parts: [number, number, number, number, number]) =>
    formatRecent(new Date(...parts).toISOString(), now)
  expect(at(2026, 0, 1, 9, 5)).toBe('heute, 09:05')
  expect(at(2025, 11, 31, 23, 59)).toBe('gestern, 23:59')
  expect(at(2025, 11, 30, 8, 0)).toBe('30. Dez. 2025')
  expect(formatRecent(new Date(2026, 2, 3, 8, 0).toISOString(), new Date(2026, 5, 1))).toBe(
    '3. März, 08:00',
  )
  expect(formatRecent('kaputt')).toBe('')
})

it('nennt den Umfang der Suche mit der Gesamtzahl', () => {
  const scope = (sources: number, total: number, extraVersions = 0) =>
    scopeText({ sources, total, extraVersions })
  expect(scope(3, 5)).toBe('3 von 5 Quellen')
  expect(scope(1, 1)).toBe('1 von 1 Quelle')
  expect(scope(0, 5)).toBe('Keine durchsuchbare Quelle ausgewählt')
  expect(scope(2, 2, 1)).toBe('2 von 2 Quellen, dazu 1 weitere Fassung')
  expect(scope(2, 2, 3)).toBe('2 von 2 Quellen, dazu 3 weitere Fassungen')
})
