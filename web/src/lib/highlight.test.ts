import { describe, expect, it } from 'vitest'
import type { TextBox } from '../../../src/shared/api.ts'
import { markRects, splitAtMark } from './highlight.ts'

const box = (start: number, end: number, x: number, y: number, page = 1): TextBox => ({
  page,
  start,
  end,
  x,
  y,
  width: (end - start) * 10,
  height: 12,
})

describe('splitAtMark', () => {
  it('rechnet in UTF-16-Einheiten', () => {
    expect(splitAtMark('🧊 kostet 54 €', 3, 9)).toEqual({
      before: '🧊 ',
      marked: 'kostet',
      after: ' 54 €',
    })
  })

  it('lehnt Bereiche ab, die nicht passen', () => {
    expect(splitAtMark('abc', 2, 2)).toBeNull()
    expect(splitAtMark('abc', -1, 2)).toBeNull()
    expect(splitAtMark('abc', 1, 4)).toBeNull()
  })
})

describe('markRects', () => {
  it('schneidet Boxen an beiden Rändern anteilig', () => {
    expect(markRects([box(0, 10, 100, 50)], 2, 5)).toEqual([
      { page: 1, x: 120, y: 50, width: 30, height: 12 },
    ])
  })

  it('behandelt Bereiche halboffen', () => {
    const boxes = [box(0, 10, 0, 0), box(10, 20, 0, 20)]
    expect(markRects(boxes, 10, 20)).toHaveLength(1)
    expect(markRects(boxes, 0, 10)).toHaveLength(1)
  })

  it('verbindet Wörter einer Zeile, aber weder Zeilen, Spalten noch Seiten', () => {
    const boxes = [
      box(0, 5, 0, 0),
      box(6, 10, 55, 1),
      box(11, 15, 200, 0),
      box(16, 20, 0, 20),
      box(21, 25, 45, 20, 2),
    ]
    expect(markRects(boxes, 0, 25)).toEqual([
      { page: 1, x: 0, y: 0, width: 95, height: 13 },
      { page: 1, x: 200, y: 0, width: 40, height: 12 },
      { page: 1, x: 0, y: 20, width: 40, height: 12 },
      { page: 2, x: 45, y: 20, width: 40, height: 12 },
    ])
  })

  it('liefert nichts, wenn keine Box getroffen ist', () => {
    expect(markRects([box(0, 5, 0, 0)], 5, 9)).toEqual([])
  })
})
