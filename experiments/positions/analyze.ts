/** Wertet aus, in welcher Einheit die API Zeichenpositionen zählt. Kein Netzwerk. */
export const UNITS = ['utf16', 'codepoint', 'utf8'] as const
export type Unit = (typeof UNITS)[number]

export function sliceBy(unit: Unit, text: string, start: number, end: number): string {
  switch (unit) {
    case 'utf16':
      return text.slice(start, end)
    case 'codepoint':
      return Array.from(text).slice(start, end).join('')
    case 'utf8':
      return Buffer.from(text, 'utf8').subarray(start, end).toString('utf8')
  }
}

export interface Analysis {
  /** Einheiten, unter denen der Bereich exakt den zitierten Text ergibt. */
  matches: Unit[]
  /** Ob der zitierte Text unverändert im Original vorkommt. Falsch heißt: Die API hat ihn umgeformt. */
  verbatim: boolean
}

export function analyze(text: string, start: number, end: number, cited: string): Analysis {
  return {
    matches: UNITS.filter((unit) => sliceBy(unit, text, start, end) === cited),
    verbatim: text.includes(cited),
  }
}

/** Einheiten, die zu allen Zitaten passen. Ohne Zitate gibt es keine Aussage. */
export function consistentUnits(analyses: Analysis[]): Unit[] {
  if (analyses.length === 0) return []
  return UNITS.filter((unit) => analyses.every((a) => a.matches.includes(unit)))
}
