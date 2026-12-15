import { createHash } from 'node:crypto'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { loadSplit } from '../../evals/load.ts'
import { MAX_PASSAGE_CHARS, MAX_UNIT_CHARS, splitPassages } from './split.ts'

const slices = (text: string) => splitPassages(text).map((p) => text.slice(p.start, p.end))

describe('splitPassages', () => {
  it('liefert bei leerem Text nichts', () => {
    expect(splitPassages('')).toEqual([])
    expect(splitPassages('\n \n')).toEqual([])
  })

  it('fasst kurze Absätze zusammen', () => {
    expect(slices('Eins.\n\nZwei.\n\nDrei.')).toEqual(['Eins.\n\nZwei.\n\nDrei.'])
  })

  it('trennt an Absatzgrenzen, wenn 800 Zeichen überschritten würden', () => {
    const a = 'a'.repeat(500)
    const b = 'b'.repeat(400)
    expect(slices(`${a}\n\n${b}`)).toEqual([a, b])
    const c = 'c'.repeat(250)
    expect(slices(`${a}\n\n${c}`)).toEqual([`${a}\n\n${c}`])
  })

  it('lässt einen langen Absatz und Tabellen ganz', () => {
    const long = `${'x'.repeat(1000)}\nzweite Zeile`
    expect(slices(long)).toEqual([long])
    const table = '| a | b |\n|---|---|\n| 1 | 2 |'
    expect(slices(`Text\n\n${table}`)).toEqual([`Text\n\n${table}`])
  })

  it('teilt überlange Absätze am Zeilenende, am Satzende, am Leerzeichen oder hart', () => {
    for (const piece of ['| Zelle | Zelle |\n', 'Ein kurzer Satz. ', 'wort ', 'x', '😀']) {
      const text = piece.repeat(Math.ceil(6000 / piece.length)).trim()
      const parts = slices(text)
      expect(parts.length).toBeGreaterThan(2)
      expect(parts.every((p) => p.length <= MAX_UNIT_CHARS && p.isWellFormed())).toBe(true)
      expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
      for (const part of parts) expect(part.startsWith(piece.trim())).toBe(true)
    }
  })

  it('kürzt überlange Überschriften nur im Pfad', () => {
    const [first, second] = splitPassages(`# ${'Titel '.repeat(1000)}`)
    expect(first?.headings[0]).toHaveLength(200)
    expect(second?.headings).toEqual(first?.headings)
  })

  it('beginnt bei jeder Überschrift neu und führt den Pfad', () => {
    const text = '# A\nEinleitung\n\n## B\nText B\n\n## C\nText C\n\n# D\nText D'
    const passages = splitPassages(text)
    expect(passages.map((p) => p.headings)).toEqual([['A'], ['A', 'B'], ['A', 'C'], ['D']])
    expect(slices(text)[0]).toBe('# A\nEinleitung')
  })

  it('behandelt Überschrift ohne Leerzeile davor und Text ohne Überschriften', () => {
    expect(slices('Text\n# Titel\nmehr')).toEqual(['Text', '# Titel\nmehr'])
    expect(splitPassages('nur Text')[0]?.headings).toEqual([])
  })

  it('behandelt CRLF und Umlaute mit korrekten Positionen', () => {
    const text = '# Ärger\r\nÜber\r\n\r\nzwei'
    const passages = splitPassages(text)
    expect(passages).toHaveLength(1)
    expect(text.slice(passages[0]?.start, passages[0]?.end)).toBe('# Ärger\r\nÜber\r\n\r\nzwei')
  })

  it('Invariante: sortiert, überlappungsfrei, jedes Nicht-Leerzeichen genau einmal', () => {
    const line = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.constantFrom('', ' ', '# Titel', '## Unter', '###  X ##', '| a | b |', 'Ärger 😀'),
      fc.string({ minLength: 300, maxLength: 500 }),
    )
    const eol = fc.constantFrom('\n', '\r\n', '\n\n')
    fc.assert(
      fc.property(fc.array(fc.tuple(line, eol), { maxLength: 30 }), (parts) => {
        const text = parts.map(([l, e]) => l + e).join('')
        const passages = splitPassages(text)
        const covered = new Array<number>(text.length).fill(0)
        let prevEnd = 0
        for (const p of passages) {
          expect(p.start).toBeGreaterThanOrEqual(prevEnd)
          expect(p.end).toBeGreaterThan(p.start)
          prevEnd = p.end
          for (let i = p.start; i < p.end; i++) covered[i] = (covered[i] ?? 0) + 1
          expect(text.slice(p.start, p.end)).toBe(text.slice(p.start, p.end).trim())
        }
        for (let i = 0; i < text.length; i++) {
          const isSpace = /\s/.test(text[i] ?? '')
          if (!isSpace) expect(covered[i]).toBe(1)
          expect(covered[i]).toBeLessThanOrEqual(1)
        }
      }),
    )
  })

  it('hält Kommentare in Markdown-Codeblöcken nicht für Überschriften', () => {
    const text =
      '# Betrieb\n\n```sh\n# Server stoppen\n\n# Server starten\n```\n\n## Urlaub\n\n```a``` b\n\n# Ende'
    expect(splitPassages(text, 'md').map((p) => p.headings)).toEqual([
      ['Betrieb'],
      ['Betrieb', 'Urlaub'],
      ['Ende'],
    ])
    expect(splitPassages(text, 'txt')).toHaveLength(5)
  })

  it('hält die Größe ein, außer bei einzelnen langen Absätzen', () => {
    const text = Array.from({ length: 20 }, (_, i) => `Absatz ${i} ${'w'.repeat(100)}`).join('\n\n')
    for (const s of slices(text)) expect(s.length).toBeLessThanOrEqual(MAX_PASSAGE_CHARS)
  })

  it('lässt die Passagen der Entwicklungsdokumente, wie die Vergleichsmessung sie einfriert', () => {
    const documents = [...loadSplit('dev').documents].sort(([a], [b]) => (a < b ? -1 : 1))
    const all = documents.map(([path, text]) => [
      path,
      splitPassages(text, path.endsWith('.md') ? 'md' : 'txt'),
    ])
    // Neuer Wert heißt: Die Messung ist ungültig und muss neu laufen.
    expect(createHash('sha256').update(JSON.stringify(all)).digest('hex')).toBe(
      'db94d58919991cd5b306499c2f20642e04421d6e1c36cf2226354bc1c47842cb',
    )
  })
})
