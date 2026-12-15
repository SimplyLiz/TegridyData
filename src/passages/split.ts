import type { FileKind } from '../shared/api.ts'
import { codeBlockScanner } from '../shared/fence.ts'

export interface Passage {
  /** Halboffener Bereich [start, end) in UTF-16-Einheiten des unveränderten Texts. */
  start: number
  end: number
  /** Überschriftenpfad (ohne `#`), von der obersten Ebene bis zur nächsten über der Passage. */
  headings: string[]
}

export const MAX_PASSAGE_CHARS = 800

/** Ab hier wird auch ein einzelner Absatz geteilt: Embedding-Modelle lehnen zu lange Texte ab. */
export const MAX_UNIT_CHARS = 2400

/** Nur für den Pfad; im Text steht die Überschrift immer ganz. */
const MAX_HEADING_CHARS = 200

interface Unit {
  start: number
  end: number
  /** Ebene und Text, wenn die Einheit mit einer Überschrift beginnt. */
  heading: { level: number; text: string } | null
}

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t#]*$/

/** Zerlegt in Absätze (Leerzeile trennt); eine Überschriftenzeile beginnt immer eine neue Einheit. */
function units(text: string, kind?: FileKind): Unit[] {
  const inCode = kind === 'md' ? codeBlockScanner() : () => false
  const result: Unit[] = []
  let current: Unit | null = null
  let pos = 0
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos)
    const lineEnd = nl === -1 ? text.length : nl
    const line = text.slice(pos, lineEnd)
    const trimmed = line.trim()
    const code = inCode(line)
    if (trimmed === '') {
      current = null
    } else {
      const start = pos + (line.length - line.trimStart().length)
      const end = pos + line.trimEnd().length
      const match = code ? null : HEADING.exec(trimmed)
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

/** Letzte Trennstelle im erlaubten Bereich: Zeilenende, sonst Satzende, sonst Leerzeichen. */
function cutPosition(text: string, start: number): number {
  const limit = start + MAX_UNIT_CHARS
  const part = text.slice(start, limit)
  for (const boundary of [/\n/g, /[.!?]\s/g, /\s/g]) {
    const last = [...part.matchAll(boundary)].at(-1)
    // Zu weit vorn entstünden Splitter; dann lieber die nächste Art von Trennstelle.
    if (last && last.index >= MAX_UNIT_CHARS / 2) return start + last.index + last[0].length
  }
  // Kein Ersatzzeichenpaar zerreißen.
  return /[\uD800-\uDBFF]$/.test(part) ? limit - 1 : limit
}

/** Teilt überlange Einheiten. Nur das erste Stück trägt die Überschrift. */
function limitUnit(text: string, unit: Unit): Unit[] {
  const parts: Unit[] = []
  let { start, heading } = unit
  while (unit.end - start > MAX_UNIT_CHARS) {
    const cut = cutPosition(text, start)
    parts.push({ start, end: start + text.slice(start, cut).trimEnd().length, heading })
    heading = null
    start = cut + (text.slice(cut).length - text.slice(cut).trimStart().length)
  }
  parts.push({ start, end: unit.end, heading })
  return parts
}

/**
 * Passagen: Überschriften beginnen immer eine neue Passage, Absätze werden bis höchstens
 * 800 Zeichen zusammengefasst. Ein längerer Absatz oder eine Tabelle bleibt ganz,
 * bis 2400 Zeichen überschritten sind.
 * In Markdown ist `# …` innerhalb eines Codeblocks keine Überschrift.
 * Jedes Nicht-Leerzeichen liegt in genau einer Passage.
 */
export function splitPassages(text: string, kind?: FileKind): Passage[] {
  const passages: Passage[] = []
  const path: { level: number; text: string }[] = []
  let open: Passage | null = null

  for (const unit of units(text, kind).flatMap((u) => limitUnit(text, u))) {
    if (unit.heading) {
      while (path.length > 0 && (path.at(-1)?.level ?? 0) >= unit.heading.level) path.pop()
      path.push(unit.heading)
      open = null
    }
    if (open && unit.end - open.start <= MAX_PASSAGE_CHARS) {
      open.end = unit.end
    } else {
      open = {
        start: unit.start,
        end: unit.end,
        headings: path.map((h) => h.text.slice(0, MAX_HEADING_CHARS)),
      }
      passages.push(open)
    }
  }
  return passages
}
