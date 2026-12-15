import { describe, expect, it } from 'vitest'
import { analyze, consistentUnits } from './analyze.ts'
import { CASES } from './cases.ts'

describe('analyze', () => {
  const text = 'Hallo 🎉. Preis: 54 €.'

  it('unterscheidet UTF-16, Codepoints und Bytes', () => {
    const cited = 'Preis: 54 €.'
    const at = text.indexOf(cited)
    const codepoint = Array.from(text.slice(0, at)).length
    const utf8 = Buffer.byteLength(text.slice(0, at))
    expect(analyze(text, at, text.length, cited).matches).toEqual(['utf16'])
    expect(analyze(text, codepoint, codepoint + 12, cited).matches).toEqual(['codepoint'])
    expect(analyze(text, utf8, Buffer.byteLength(text), cited).matches).toEqual(['utf8'])
  })

  it('erkennt umgeformten Text', () => {
    expect(analyze('für', 0, 4, 'für')).toEqual({ matches: [], verbatim: false })
  })

  it('behauptet ohne Zitate nichts', () => {
    expect(consistentUnits([])).toEqual([])
  })
})

describe('Testtexte', () => {
  it('trennen alle drei Zählweisen', () => {
    const emoji = CASES.find((c) => c.id === 'emoji')?.text ?? ''
    const lengths = [emoji.length, Array.from(emoji).length, Buffer.byteLength(emoji)]
    expect(new Set(lengths).size).toBe(3)
  })

  it('enthalten echte kombinierende Zeichen', () => {
    const nfd = CASES.find((c) => c.id === 'kombinierend')?.text ?? ''
    expect(nfd).not.toBe(nfd.normalize('NFC'))
  })
})
