export interface Passage {
  /** Halboffener Bereich [start, end) in UTF-16-Einheiten des unveränderten Texts. */
  start: number
  end: number
  /** Überschriftenpfad (ohne `#`), von der obersten Ebene bis zur nächsten über der Passage. */
  headings: string[]
}

export const MAX_PASSAGE_CHARS = 800

interface Unit {
  start: number
  end: number
  /** Ebene und Text, wenn die Einheit mit einer Überschrift beginnt. */
  heading: { level: number; text: string } | null
}

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t#]*$/

/** Zerlegt in Absätze (Leerzeile trennt); eine Überschriftenzeile beginnt immer eine neue Einheit. */
function units(text: string): Unit[] {
  const result: Unit[] = []
  let current: Unit | null = null
  let pos = 0
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos)
    const lineEnd = nl === -1 ? text.length : nl
    const line = text.slice(pos, lineEnd)
    const trimmed = line.trim()
    if (trimmed === '') {
      current = null
    } else {
      const start = pos + (line.length - line.trimStart().length)
      const end = pos + line.trimEnd().length
      const match = HEADING.exec(trimmed)
      if (match || !current) {
        current = {
          start,
          end,
          heading: match ? { level: match[1]?.length ?? 1, text: match[2] ?? '' } : null,
        }
        result.push(current)
      } else {
        current.end = end
      }
    }
    pos = lineEnd + 1
  }
  return result
}

/**
 * Passagen: Überschriften beginnen immer eine neue Passage, Absätze werden bis höchstens
 * 800 Zeichen zusammengefasst. Ein längerer Absatz oder eine Tabelle bleibt ganz.
 * Jedes Nicht-Leerzeichen liegt in genau einer Passage.
 */
export function splitPassages(text: string): Passage[] {
  const passages: Passage[] = []
  const path: { level: number; text: string }[] = []
  let open: Passage | null = null

  for (const unit of units(text)) {
    if (unit.heading) {
      while (path.length > 0 && (path.at(-1)?.level ?? 0) >= unit.heading.level) path.pop()
      path.push(unit.heading)
      open = null
    }
    if (open && unit.end - open.start <= MAX_PASSAGE_CHARS) {
      open.end = unit.end
    } else {
      open = { start: unit.start, end: unit.end, headings: path.map((h) => h.text) }
      passages.push(open)
    }
  }
  return passages
}
