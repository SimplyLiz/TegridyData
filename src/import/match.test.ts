import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { loadDiffSet } from '../../evals/diff/load.ts'
import { splitPassages } from '../passages/split.ts'
import { matchPassages } from './match.ts'

const split = (text: string, path = 'x.md') => ({
  text,
  passages: splitPassages(text, path.endsWith('.md') ? 'md' : 'txt'),
})
const unchanged = (current: string, other: string) =>
  matchPassages(split(current), split(other)).map((range) => range !== null)

describe('matchPassages auf den Diff-Paaren', () => {
  const set = loadDiffSet()
  const load = (path: string) => split(set.documents.get(path) ?? '', path)

  // Nummern der Passagen ohne Gegenstück, je Richtung.
  it.each([
    ['besucher', [], []],
    ['messmittel', [2], [2]],
    ['leihgeraete', [2], [2]],
    ['dienstfahrzeuge', [0, 1, 2, 4], [0, 1, 2, 4]],
    ['einkauf', [1, 2, 3, 5], [1, 2, 3, 5]],
    ['einarbeitung', [0, 1], [0, 1]],
  ])('%s: genau die geänderten Passagen fallen auf', (id, inNew, inOld) => {
    const pair = set.pairs.find((p) => p.id === id)
    if (!pair) throw new Error(`Paar ${id} fehlt`)
    const before = load(pair.documents.old)
    const after = load(pair.documents.new)
    const changed = (a: typeof before, b: typeof before) =>
      matchPassages(a, b).flatMap((range, i) => (range ? [] : [i]))
    expect(changed(after, before)).toEqual(inNew)
    expect(changed(before, after)).toEqual(inOld)

    // Jede Solländerung liegt in einer Passage, die als geändert gilt.
    const indexOf = ({ text, passages }: typeof before, quote: string) =>
      passages.findIndex((p) => text.slice(p.start, p.end).includes(quote))
    for (const change of pair.changes) {
      if ('new' in change) expect(inNew).toContain(indexOf(after, change.new))
      if ('old' in change) expect(inOld).toContain(indexOf(before, change.old))
    }
  })

  it('deckt alle Paare ab', () => {
    expect(set.pairs.map((p) => p.id).sort()).toEqual([
      'besucher',
      'dienstfahrzeuge',
      'einarbeitung',
      'einkauf',
      'leihgeraete',
      'messmittel',
    ])
  })
})

describe('matchPassages', () => {
  it('nennt die Fundstelle in der anderen Fassung', () => {
    const other = split('Vorspann.\n\n# A\n\nEs  kostet\n5 €.')
    const [range] = matchPassages(split('# A\nEs kostet 5 €.'), other)
    expect(other.text.slice(range?.start, range?.end)).toBe('# A\n\nEs  kostet\n5 €.')
  })

  it('meldet eine geänderte übergeordnete Überschrift auch darunter', () => {
    expect(unchanged('# B\n\n## Preis\n\n5 €', '# A\n\n## Preis\n\n5 €')).toEqual([false, false])
  })

  it('meldet Streichungen am Rand desselben Absatzes', () => {
    expect(unchanged('# A\n\nx\n\n# B', '# A\n\nx y\n\n# B')).toEqual([false, true])
    expect(unchanged('Parken ist frei.', 'Nur für Gäste: Parken ist frei.')).toEqual([false])
  })

  it('lässt Passagen neben einem gestrichenen oder neuen Absatz unverändert', () => {
    const a = `a ${'a'.repeat(600)}`
    const b = `b ${'b'.repeat(600)}`
    const c = `c ${'c'.repeat(600)}`
    expect(unchanged(`${a}\n\n${c}`, `${a}\n\n${b}\n\n${c}`)).toEqual([true, true])
    expect(unchanged(`${a}\n\n${b}\n\n${c}`, `${a}\n\n${c}`)).toEqual([true, false, true])
  })

  it('unterscheidet Groß- und Kleinschreibung, aber nicht die Unicode-Form', () => {
    expect(unchanged('Über uns', 'Über uns')).toEqual([true])
    expect(unchanged('Über uns', 'über uns')).toEqual([false])
  })

  it('kommt mit leerem Text und hart geteilten Wörtern zurecht', () => {
    expect(unchanged('', 'a')).toEqual([])
    expect(unchanged('a', '')).toEqual([false])
    const long = 'x'.repeat(6000)
    expect(unchanged(long, ` ${long}`)).toEqual([true, true, true])
    expect(unchanged(long, `${long}y`)).toEqual([false, false, false])
  })

  it('Invariante: anderer Leerraum ändert nie etwas, ein neues Wort nur seine Umgebung', () => {
    const word = fc.stringMatching(/^[a-zäöü]{1,12}$/)
    const gap = fc.constantFrom(' ', '  ', '\n', '\r\n', '\n\n', '\n \n\t')
    fc.assert(
      fc.property(
        fc.array(fc.tuple(word, gap, gap), { minLength: 1, maxLength: 400 }),
        fc.nat(),
        (parts, seed) => {
          const before = parts.map(([w, g]) => w + g).join('')
          const after = parts.map(([w, , g]) => w + g).join('')
          expect(unchanged(after, before)).not.toContain(false)

          const at = seed % parts.length
          const edited = parts.map(([w, , g], i) => (i === at ? 'NEU' : w) + g).join('')
          const { text, passages } = split(edited)
          const result = unchanged(edited, before)
          const hit = passages.findIndex((p) => text.slice(p.start, p.end).includes('NEU'))
          expect(result[hit]).toBe(false)
          // Höchstens die direkten Nachbarn sind mitbetroffen, wenn sie mitten im Absatz anschließen.
          expect(result.every((ok, i) => ok || Math.abs(i - hit) <= 1)).toBe(true)
        },
      ),
    )
  })
})
