import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { FileKind } from '../../../src/shared/api.ts'
import { type Block, splitBlocks } from './blocks.ts'

const textOf = (blocks: Block[], only?: 'marked') =>
  blocks
    .flatMap((block) => block.runs)
    .filter((run) => !only || run.marked)
    .map((run) => run.text)
    .join('')
const headings = (text: string, kind: FileKind = 'md') =>
  splitBlocks(text, kind, null)
    .filter((block) => block.level !== null)
    .map((block) => [block.level, textOf([block])])

const line = fc.oneof(
  fc.constantFrom('', '# Titel', '### Drei ###', '#kein', '```', '~~~', '   ## 🧊', '\r', '#\r'),
  fc.string({ unit: 'grapheme' }),
)
const anyText = fc.array(line).map((lines) => lines.join('\n'))
const anyKind = fc.constantFrom<FileKind>('txt', 'md', 'docx', 'pdf')

describe('splitBlocks', () => {
  it('lässt jedes Zeichen stehen und markiert genau den Bereich', () => {
    fc.assert(
      fc.property(anyText, anyKind, fc.nat(), fc.nat(), (text, kind, a, b) => {
        const [start, end] = [a % (text.length + 1), b % (text.length + 1)].sort((x, y) => x - y)
        const blocks = splitBlocks(text, kind, { start: start ?? 0, end: end ?? 0 })
        expect(textOf(blocks)).toBe(text)
        expect(textOf(blocks, 'marked')).toBe(text.slice(start, end))
        let position = 0
        for (const block of blocks) {
          expect(block.start).toBe(position)
          position += textOf([block]).length
        }
      }),
    )
  })

  it('erkennt Überschriften samt Ebene', () => {
    expect(headings('# Eins\nText\n###### Sechs\n####### Sieben\n#ohne\n##')).toEqual([
      [1, '# Eins'],
      [6, '###### Sechs'],
      [2, '##'],
    ])
  })

  it('hält Kommentare in Codeblöcken nicht für Überschriften', () => {
    expect(headings('```sh\n# nein\n``\n# nein\n```\n# ja')).toEqual([[1, '# ja']])
    expect(headings('```\n# ja', 'docx')).toEqual([[1, '# ja']])
  })

  it('gestaltet TXT nicht', () => {
    expect(headings('# Titel', 'txt')).toEqual([])
  })

  it('markiert über eine Überschrift und mehrere Absätze hinweg', () => {
    const text = 'Vorher.\n\n## Preis\n\n54 €.\n\nNetto.\n\nDanach.'
    const start = text.indexOf('## Preis')
    const end = text.indexOf('\n\nDanach')
    const blocks = splitBlocks(text, 'md', { start, end })
    expect(textOf(blocks, 'marked')).toBe('## Preis\n\n54 €.\n\nNetto.')
    expect(blocks.map((block) => block.level)).toEqual([null, 2, null])
  })

  it('markiert nichts, wenn der Bereich nicht passt', () => {
    expect(textOf(splitBlocks('abc', 'md', { start: 2, end: 9 }), 'marked')).toBe('')
  })
})
