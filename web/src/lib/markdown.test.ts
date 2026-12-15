import fc from 'fast-check'
import type { Nodes } from 'mdast'
import { expect, it } from 'vitest'
import { parseMarkdown } from './markdown.ts'

const blocks = [
  'Ein Absatz mit **62 €** und [Link](https://x.y).',
  '## Titel',
  '- a\n- b\n\n  Noch b.',
  '3. c\n4. d',
  '> Zitat\nweiter',
  '| A | B |\n|---|---|\n| 1 | 2 |',
  '```sh\n# Kommentar\n\nweiter im Code\n\nund weiter\n```',
  '- e\n  ```\n  Code im Punkt\n  ```',
]

function check(node: Nodes, source: string): string {
  if (node.type === 'text') {
    expect(source.slice(node.position?.start.offset, node.position?.end.offset)).toBe(node.value)
    return node.value
  }
  if (node.type === 'code') {
    expect(source.slice(node.position?.start.offset)).toMatch(/^```/)
    return `{${node.value}}`
  }
  return 'children' in node
    ? `${node.type}(${node.children.map((child) => check(child, source)).join()})`
    : node.type
}

it('liest lange Texte in Teilen und kommt auf dasselbe wie bei jedem Stück allein', () => {
  fc.assert(
    fc.property(fc.array(fc.constantFrom(...blocks), { minLength: 5, maxLength: 9 }), (picked) => {
      // Absätze dazwischen trennen Listen, die sonst zusammenwüchsen.
      const pieces = picked.flatMap((block) => [block, `Absatz ${'wort '.repeat(1500)}Ende.`])
      const source = pieces.join('\n\n')
      const expected = pieces.map((piece) => check(parseMarkdown(piece), piece).slice(5, -1))
      expect(check(parseMarkdown(source), source)).toBe(`root(${expected.join()})`)
    }),
    { numRuns: 30 },
  )
})

it('zerschneidet keinen langen Codeblock', () => {
  const code = 'zeile\n\n# kein Titel\n\n'.repeat(4000).trim()
  const root = parseMarkdown(`\`\`\`\n${code}\n\`\`\`\n\nDanach.`)
  expect(root.children.map((node) => node.type)).toEqual(['code', 'paragraph'])
  expect(root.children[0]).toMatchObject({ value: code })
})
