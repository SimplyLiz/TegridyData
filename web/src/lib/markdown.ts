import type { Heading, Nodes, Root, Table, TableCell, Text } from 'mdast'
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

function parsePiece(text: string): Root {
  // Der Parser zählt ein BOM nicht mit, alle Positionen wären um eins verschoben.
  return fromMarkdown(text.replace(/^﻿/, ' '), {
    extensions: [gfmTable(), { disable: { null: disabled } }],
    mdastExtensions: [gfmTableFromMarkdown()],
  })
}

/** Der Parser wird mit der Länge überproportional langsam, deshalb kommen lange Texte in Teilen. */
const PIECE = 20_000

export function parseMarkdown(text: string): Root {
  const root: Root = { type: 'root', children: [] }
  for (let start = 0; start < text.length; ) {
    let length = PIECE
    let end = cutAfter(text, start + length)
    let piece = parsePiece(text.slice(start, end))
    while (end < text.length && endsInOpenCode(piece, text.slice(start, end))) {
      length *= 2
      end = cutAfter(text, start + length)
      piece = parsePiece(text.slice(start, end))
    }
    if (start > 0) shift(piece, start)
    root.children.push(...piece.children)
    start = end
  }
  return root
}

/** Nach einer Leerzeile beendet Text ohne Einzug, `>` und Listenzeichen alles außer einem Codeblock. */
function cutAfter(text: string, from: number): number {
  if (from >= text.length) return text.length
  const border = /\n[ \t]*\r?\n(?=[^\s>*+\-\d])/g
  border.lastIndex = from
  return border.exec(text) ? border.lastIndex : text.length
}

function endsInOpenCode(root: Root, source: string): boolean {
  const last = root.children.at(-1)
  if (last?.type !== 'code') return false
  const lines = source.slice(last.position?.start.offset, last.position?.end.offset).split('\n')
  const fence = /^ *(`+|~+)/.exec(lines[0] ?? '')?.[1] ?? ''
  const end = lines.at(-1)?.trim() ?? ''
  return lines.length < 2 || !end.startsWith(fence) || end !== fence.charAt(0).repeat(end.length)
}

function shift(node: Nodes, by: number): void {
  if (node.position) {
    node.position.start.offset = (node.position.start.offset ?? 0) + by
    node.position.end.offset = (node.position.end.offset ?? 0) + by
  }
  if ('children' in node) for (const child of node.children) shift(child, by)
}

/**
 * Text aus `src/extract/docx.ts`. Von dort stammen nur `# ` vor Überschriften, `| … |` um
 * Tabellenzeilen und der Schrägstrich in `\#` und `\|`. Alles andere steht so im Dokument.
 */
export function parseDocx(text: string): Root {
  const root: Root = { type: 'root', children: [] }
  const textNode = (start: number, end: number, escaped: RegExp): Text => ({
    type: 'text',
    value: text.slice(start, end).replace(escaped, '$1'),
    position: between(start, end),
  })
  let paragraph = null as { start: number; end: number } | null
  let table: Table | null = null
  const closeParagraph = () => {
    if (!paragraph) return
    const { start, end } = paragraph
    root.children.push({
      type: 'paragraph',
      children: [textNode(start, end, /^(\s*)\\(?=#{1,6}(?:\s|$))/gm)],
      position: between(start, end),
    })
    paragraph = null
  }
  for (let start = 0; start < text.length; ) {
    const newline = text.indexOf('\n', start)
    const end = newline < 0 ? text.length : newline
    const line = text.slice(start, end)
    const marks = /^(#{1,6}) +(?=\S)/.exec(line)
    if (/^\| .* \|$/.test(line)) {
      closeParagraph()
      if (!table) {
        table = { type: 'table', children: [], position: between(start, end) }
        root.children.push(table)
      }
      const cells: TableCell[] = []
      for (const match of line.slice(1).matchAll(/((?:\\\||[^|])*)\|/g)) {
        const content = match[1] ?? ''
        const from = start + 1 + match.index + (content.length - content.trimStart().length)
        const to = from + content.trim().length
        cells.push({
          type: 'tableCell',
          children: to > from ? [textNode(from, to, /()\\(?=\|)/g)] : [],
          position: between(start + 1 + match.index, start + 1 + match.index + match[0].length),
        })
      }
      table.children.push({ type: 'tableRow', children: cells, position: between(start, end) })
    } else {
      table = null
      if (marks) {
        closeParagraph()
        root.children.push({
          type: 'heading',
          depth: (marks[1] ?? '#').length as Heading['depth'],
          children: [textNode(start + marks[0].length, end, /(?!)()/g)],
          position: between(start, end),
        })
      } else if (line.trim() === '') closeParagraph()
      else paragraph = { start: paragraph?.start ?? start, end }
    }
    start = end + 1
  }
  closeParagraph()
  return root
}

const between = (start: number, end: number): NonNullable<Text['position']> => ({
  start: { line: 1, column: 1, offset: start },
  end: { line: 1, column: 1, offset: end },
})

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
