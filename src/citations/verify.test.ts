import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { isExactQuote } from './verify.ts'

const anyText = fc.string({ unit: 'grapheme', minLength: 1 })

describe('isExactQuote', () => {
  it('akzeptiert jeden echten Ausschnitt, auch mit Emojis und kombinierenden Zeichen', () => {
    fc.assert(
      fc.property(anyText, anyText, anyText, (before, quote, after) => {
        const range = { start: before.length, end: before.length + quote.length }
        expect(isExactQuote(before + quote + after, range, quote)).toBe(true)
      }),
    )
  })

  it.each([
    ['verschoben', { start: 1, end: 5 }],
    ['negativ', { start: -4, end: 4 }],
    ['leer', { start: 2, end: 2 }],
    ['über das Textende hinaus', { start: 0, end: 99 }],
    ['keine ganze Zahl', { start: 0, end: Number.NaN }],
  ])('lehnt ab: %s', (_name, range) => {
    expect(isExactQuote('54 € netto', range, '54 €')).toBe(false)
  })

  it('setzt NFC und NFD nicht gleich', () => {
    const nfd = 'für'.normalize('NFD')
    expect(isExactQuote(nfd, { start: 0, end: nfd.length }, 'für')).toBe(false)
  })
})
