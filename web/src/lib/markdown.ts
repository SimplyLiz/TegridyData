import type { Root } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTable } from 'micromark-extension-gfm-table'

/**
 * Absätze, Überschriften, Listen, Tabellen, Zitate, Code, fett, kursiv und Links.
 * Abgeschaltet ist, was Text verschwinden ließe oder umdeutet: HTML, Bilder, Linkdefinitionen,
 * `&amp;` und Code durch bloßes Einrücken. Es bleibt wörtlich stehen.
 */
const disabled = [
  'autolink',
  'characterReference',
  'codeIndented',
  'definition',
  'htmlFlow',
  'htmlText',
  'labelStartImage',
  'setextUnderline',
]

export function parseMarkdown(text: string): Root {
  // Der Parser zählt ein BOM nicht mit, alle Positionen wären um eins verschoben.
  return fromMarkdown(text.replace(/^﻿/, ' '), {
    extensions: [gfmTable(), { disable: { null: disabled } }],
    mdastExtensions: [gfmTableFromMarkdown()],
  })
}

/** Position jedes Zeichens von `value` im Quelltext. Dort stehen zusätzlich `\`, Einzüge und `>`. */
export function sourcePositions(value: string, source: string, start: number, end: number) {
  const positions: number[] = []
  let at = start
  for (const char of value.split('')) {
    const same = (other: string | undefined) =>
      other === char || (char === ' ' && other !== undefined && /\s/.test(other))
    let found = at
    while (found < end && !same(source[found])) found++
    if (found < end) at = found
    positions.push(Math.min(at, end - 1))
    at++
  }
  return positions
}

/** „Mitarbeiter*innen und Kolleg*innen“ ist keine Hervorhebung. */
export function isGenderStar(source: string, start: number): boolean {
  return source[start] === '*' && /\p{L}$/u.test(source.slice(Math.max(0, start - 2), start))
}

/** Nummern wie im Quelltext. Nur durchgehend gleiche („1. 1. 1.“) zählt der Browser selbst. */
export function listNumbers(source: string, starts: number[]): number[] | null {
  const numbers = starts.map((start) => Number.parseInt(source.slice(start, start + 9), 10))
  return new Set(numbers).size > 1 && !numbers.some(Number.isNaN) ? numbers : null
}

/** Nur Webadressen und Mail, nie `javascript:` oder Pfade in die App. */
export function safeUrl(url: string): string | undefined {
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : undefined
}

/** Schließt ein noch offenes `**` am Ende des Stroms, damit die Sternchen nicht aufblitzen. */
export function closeBold(text: string): string {
  const inFence = (text.match(/^ {0,3}```/gm)?.length ?? 0) % 2 === 1
  const line = text.slice(text.lastIndexOf('\n') + 1)
  if (inFence || line.split('**').length % 2 === 1) return text
  return text.endsWith('**') ? text.slice(0, -2) : `${text.trimEnd()}**`
}
