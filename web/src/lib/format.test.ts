import { expect, it } from 'vitest'
import { formatPages } from './format.ts'

it('fasst Seitennummern zusammen', () => {
  expect(formatPages([])).toBe('')
  expect(formatPages([3])).toBe('3')
  expect(formatPages([7, 5, 3, 6])).toBe('3, 5–7')
  expect(formatPages([1, 2, 9, 10, 11, 12])).toBe('1, 2, 9–12')
})
