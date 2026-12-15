import type { TextBox } from '../../../src/shared/api.ts'

export interface MarkRect {
  page: number
  x: number
  y: number
  width: number
  height: number
}

/** Teilt den Text an der Markierung. null, wenn der Bereich nicht zum Text passt. */
export function splitAtMark(
  text: string,
  start: number,
  end: number,
): { before: string; marked: string; after: string } | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null
  if (start < 0 || end <= start || end > text.length) return null
  return { before: text.slice(0, start), marked: text.slice(start, end), after: text.slice(end) }
}

/** Rechtecke für [start, end). Teilweise getroffene Boxen werden anteilig nach Zeichen geschnitten. */
export function markRects(boxes: readonly TextBox[], start: number, end: number): MarkRect[] {
  const rects: MarkRect[] = []
  for (const box of boxes) {
    const from = Math.max(start, box.start)
    const to = Math.min(end, box.end)
    if (to <= from) continue
    const perChar = box.width / (box.end - box.start)
    const rect = {
      page: box.page,
      x: box.x + (from - box.start) * perChar,
      y: box.y,
      width: (to - from) * perChar,
      height: box.height,
    }
    const previous = rects.at(-1)
    if (previous && continuesLine(previous, rect)) {
      const right = rect.x + rect.width
      const bottom = Math.max(previous.y + previous.height, rect.y + rect.height)
      previous.y = Math.min(previous.y, rect.y)
      previous.width = right - previous.x
      previous.height = bottom - previous.y
    } else {
      rects.push(rect)
    }
  }
  return rects
}

/** Wortlücken schließen, aber nicht über Spalten hinweg. */
function continuesLine(left: MarkRect, right: MarkRect): boolean {
  if (left.page !== right.page) return false
  const gap = right.x - (left.x + left.width)
  const overlap = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y)
  const height = Math.min(left.height, right.height)
  return gap >= -0.2 * height && gap <= 0.8 * height && overlap >= 0.6 * height
}
