import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fuse } from './fusion.ts'

describe('fuse', () => {
  it('mischt nach 1 / (k + Rang)', () => {
    // b: 1/62 + 1/61, a: 1/61, c: 1/62
    expect(
      fuse([
        ['a', 'b'],
        ['b', 'c'],
      ]),
    ).toEqual(['b', 'a', 'c'])
  })

  it('kleines k gibt einem ersten Platz mehr Gewicht als zwei hinteren', () => {
    const rankings = [
      ['a', 'x', 'y', 'b'],
      ['c', 'v', 'w', 'b'],
    ]
    expect(fuse(rankings)[0]).toBe('b')
    expect(fuse(rankings, 0)[0]).toBe('a')
  })

  it('löst Gleichstand nach ID auf, unabhängig von der Reihenfolge der Suchwege', () => {
    expect(
      fuse([
        ['b', 'a'],
        ['a', 'b'],
      ]),
    ).toEqual(['a', 'b'])
    expect(fuse([['b'], ['a']])).toEqual(['a', 'b'])
  })

  it('lässt eine einzelne Rangfolge unverändert, auch neben einer leeren', () => {
    expect(fuse([['c', 'a', 'b'], []])).toEqual(['c', 'a', 'b'])
    expect(fuse([])).toEqual([])
  })

  it('zählt eine doppelte ID nur am besten Platz', () => {
    expect(fuse([['a', 'a', 'b'], ['b']])).toEqual(['b', 'a'])
  })

  it('enthält jede ID genau einmal und hängt nicht an der Reihenfolge der Listen', () => {
    const ranking = fc.uniqueArray(fc.constantFrom(...'abcdefghij'))
    fc.assert(
      fc.property(fc.array(ranking, { maxLength: 4 }), (rankings) => {
        const fused = fuse(rankings)
        expect([...fused].sort()).toEqual([...new Set(rankings.flat())].sort())
        expect(fuse([...rankings].reverse())).toEqual(fused)
      }),
    )
  })
})
