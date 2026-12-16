import type { TextBox } from '../shared/api.ts'
import type { TextRange } from './match.ts'

/** Mehr Zeilen hat keine übliche Kopf- oder Fußzeile. Begrenzt den Schaden bei gleichen Seiten. */
const MAX_LINES = 5
/** Gerade und ungerade Seiten haben oft verschiedene Kopfzeilen. */
const MAX_DISTANCE = 2

interface Sheet {
  page: number
  lines: TextRange[]
}

/** Gleiche Zeile, abgesehen von einer mitlaufenden Seitenzahl. */
function repeats(a: string, b: string, distance: number): boolean {
  const tokens = (line: string) => line.normalize('NFC').match(/\d+|[^\d\s]+/g) ?? []
  const [x, y] = [tokens(a), tokens(b)]
  return (
    x.length === y.length &&
    x.every((token, i) => {
      const other = y[i] as string
      return token === other || (/^\d/.test(token) && Number(other) - Number(token) === distance)
    })
  )
}

/**
 * Laufende Kopf- und Fußzeilen: Zeilen, die sich am Anfang oder Ende benachbarter Seiten
 * wiederholen. Von außen nach innen, die erste abweichende Zeile beendet den Bereich. Ohne Seiten
 * oder bei nur einer Seite gibt es keine: Dann ist nicht zu unterscheiden, was läuft und was Inhalt ist.
 */
export function runningLines(text: string, boxes: readonly TextBox[]): TextRange[] {
  const pages = new Map<number, TextRange>()
  for (const { page, start, end } of boxes) {
    const range = pages.get(page)
    if (!range) pages.set(page, { start, end })
    else {
      range.start = Math.min(range.start, start)
      range.end = Math.max(range.end, end)
    }
  }
  const sheets: Sheet[] = [...pages].map(([page, range]) => ({
    page,
    lines: [...text.slice(range.start, range.end).matchAll(/[^\n]*\S[^\n]*/g)].map((m) => ({
      start: range.start + m.index,
      end: range.start + m.index + m[0].length,
    })),
  }))
  const read = ({ start, end }: TextRange) => text.slice(start, end)
  const found = new Map<number, TextRange>()
  for (const at of [(i: number) => i, (i: number) => -1 - i]) {
    for (const sheet of sheets) {
      for (let i = 0; i < MAX_LINES; i++) {
        const line = sheet.lines.at(at(i))
        const running =
          line &&
          i < sheet.lines.length &&
          sheets.some((other) => {
            const distance = other.page - sheet.page
            const same = i < other.lines.length ? other.lines.at(at(i)) : undefined
            return (
              distance !== 0 &&
              Math.abs(distance) <= MAX_DISTANCE &&
              same !== undefined &&
              repeats(read(line), read(same), distance)
            )
          })
        if (!running) break
        found.set(line.start, line)
      }
    }
  }
  return [...found.values()].sort((a, b) => a.start - b.start)
}
