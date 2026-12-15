import { describe, expect, it } from 'vitest'
import type { SearchablePassage } from '../store/store.ts'
import { search } from './search.ts'

const passage = (id: string, vector: number[] | null): SearchablePassage => ({
  id,
  documentTextId: 'd',
  title: 't',
  kind: 'txt',
  start: 0,
  end: 1,
  page: null,
  headings: [],
  vector: vector && Float32Array.from(vector),
})

function run(
  passages: SearchablePassage[],
  query: number[] | Error,
  k = 10,
  words: string[] | Error = [],
) {
  let calls = 0
  const logs: string[] = []
  const embedder = {
    model: 'm',
    async embed() {
      calls++
      if (query instanceof Error) throw query
      return [Float32Array.from(query)]
    },
  }
  const keywords = () => {
    if (words instanceof Error) throw words
    return words
  }
  const deps = { embedder, keywords, log: (message: string) => logs.push(message) }
  return search(deps, passages, 'Frage', k).then((r) => ({
    status: r.status,
    ids: r.hits.map((h) => h.id),
    calls,
    logs,
  }))
}

describe('search', () => {
  it('ordnet nach Kosinus, nicht nach Länge, und löst Gleichstand nach ID auf', async () => {
    const passages = [
      passage('c', [1, 0]),
      passage('lang', [50, 50]),
      passage('b', [3, 0]),
      passage('a', [2, 0]),
      passage('null', [0, 0]),
    ]
    const result = await run(passages, [1, 0])
    expect(result).toMatchObject({ status: 'ok', ids: ['a', 'b', 'c', 'lang', 'null'] })
    expect((await run([...passages].reverse(), [1, 0], 2)).ids).toEqual(['a', 'b'])
  })

  it('hängt fehlende Stichworttreffer an, ohne einen Vektortreffer zu verdrängen', async () => {
    const passages = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => passage(id, [10 - i, i]))
    const words = ['f', 'a', 'e', 'd', 'c']
    expect((await run(passages, [1, 0], 2, words)).ids).toEqual(['a', 'b', 'f', 'e', 'd'])
    expect((await run(passages, [1, 0], 2, ['unbekannt'])).ids).toEqual(['a', 'b'])
  })

  it('Regel 3: hält leer, Ausfall eines Wegs, beider Wege und fehlende Vektoren auseinander', async () => {
    const full = passage('a', [1, 0])
    const bare = passage('x', null)
    const down = new Error('aus')
    expect(await run([], [1, 0])).toMatchObject({ status: 'leer', ids: [], calls: 0 })
    expect(await run([full, bare], [1, 0], 10, ['x'])).toMatchObject({
      status: 'teilweise',
      ids: ['a', 'x'],
    })
    expect(await run([bare], [1, 0], 10, ['x'])).toMatchObject({ status: 'teilweise', calls: 0 })
    expect(await run([full], down, 10, ['a'])).toMatchObject({ status: 'teilweise', ids: ['a'] })
    expect(await run([full], down)).toMatchObject({ status: 'teilweise', ids: [] })
    expect(await run([full], [1, 0], 10, down)).toMatchObject({ status: 'teilweise', ids: ['a'] })
    expect(await run([bare], [1, 0], 10, down)).toMatchObject({ status: 'fehler' })
    const both = await run([full], down, 10, down)
    expect(both).toMatchObject({ status: 'fehler', ids: [] })
    expect(both.logs).toHaveLength(2)
  })

  it('vergleicht nie über Dimensionen hinweg', async () => {
    expect((await run([passage('a', [1, 0, 0])], [1, 0])).ids).toEqual([])
  })
})
