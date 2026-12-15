/** Halboffener Bereich [start, end) in UTF-16-Einheiten, wie `String.prototype.slice`. */
export interface TextRange {
  start: number
  end: number
}

/** Regel 2: Ein Zitat gilt nur, wenn der Bereich exakt den zitierten Text ergibt. */
export function isExactQuote(text: string, range: TextRange, quoted: string): boolean {
  const { start, end } = range
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false
  if (start < 0 || end <= start || end > text.length) return false
  return text.slice(start, end) === quoted
}
