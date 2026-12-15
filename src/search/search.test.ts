import { describe, expect, it } from 'vitest'
import type { SearchablePassage } from '../store/store.ts'
import { search } from './search.ts'

const passage = (id: string, vector: number[] | null): SearchablePassage => ({
  id,
  documentTextId: 'd',
  title: 't',
  start: 0,
  end: 1,
  page: null,
  headings: [],
  vector: vector && Float32Array.from(vector),
})

function run(passages: SearchablePassage[], query: number[] | Error, k = 10) {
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
  const deps = { embedder, log: (message: string) => logs.push(message) }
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

  it('Regel 3: hält leer, Ausfall und fehlende Vektoren auseinander', async () => {
    const full = passage('a', [1, 0])
    expect(await run([], [1, 0])).toMatchObject({ status: 'leer', ids: [], calls: 0 })
    expect(await run([passage('x', null)], [1, 0])).toMatchObject({ status: 'leer', calls: 0 })
    expect(await run([full, passage('x', null)], [1, 0])).toMatchObject({
      status: 'teilweise',
      ids: ['a'],
    })
    const failed = await run([full], new Error('aus'))
    expect(failed).toMatchObject({ status: 'fehler', ids: [] })
    expect(failed.logs).toHaveLength(1)
  })

  it('vergleicht nie über Dimensionen hinweg', async () => {
    expect((await run([passage('a', [1, 0, 0])], [1, 0])).status).toBe('fehler')
  })
})
