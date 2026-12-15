import { describe, expect, it } from 'vitest'
import { ollamaEmbedder } from './ollama.ts'

function fakeFetch(handler: (body: { input: string[]; truncate: boolean }) => Response) {
  const calls: { input: string[]; truncate: boolean; model: string }[] = []
  const fn = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body))
    calls.push(body)
    return handler(body)
  }) as typeof fetch
  return { fn, calls }
}
const json = (embeddings: unknown) => new Response(JSON.stringify({ embeddings }))

describe('ollamaEmbedder', () => {
  it('teilt in Batches, setzt truncate false und behält die Reihenfolge', async () => {
    const { fn, calls } = fakeFetch((b) => json(b.input.map((t) => [t.length, 1])))
    const embedder = ollamaEmbedder({ fetch: fn, batchSize: 2 })
    const out = await embedder.embed(['a', 'bb', 'ccc'], 'passage')
    expect(calls.map((c) => c.input)).toEqual([['a', 'bb'], ['ccc']])
    expect(calls.every((c) => c.truncate === false && c.model === 'bge-m3')).toBe(true)
    expect(out.map((v) => v[0])).toEqual([1, 2, 3])
  })

  it('meldet HTTP-Fehler', async () => {
    const { fn } = fakeFetch(() => new Response('zu lang', { status: 400 }))
    await expect(ollamaEmbedder({ fetch: fn }).embed(['a'], 'frage')).rejects.toThrow(/HTTP 400/)
  })

  it('meldet falsche Anzahl', async () => {
    const { fn } = fakeFetch(() => json([[1]]))
    await expect(ollamaEmbedder({ fetch: fn }).embed(['a', 'b'], 'frage')).rejects.toThrow(
      /2 Vektoren erwartet, 1 erhalten/,
    )
  })

  it('meldet uneinheitliche Dimension über Batches hinweg', async () => {
    let n = 0
    const { fn } = fakeFetch((b) => json(b.input.map(() => new Array(++n + 1).fill(1))))
    await expect(
      ollamaEmbedder({ fetch: fn, batchSize: 1 }).embed(['a', 'b'], 'passage'),
    ).rejects.toThrow(/uneinheitlich/)
    const { fn: fn2 } = fakeFetch(() => json([[1, 2], [1]]))
    await expect(ollamaEmbedder({ fetch: fn2 }).embed(['a', 'b'], 'passage')).rejects.toThrow(
      /uneinheitlich/,
    )
  })

  it('meldet nicht endliche Werte und leere Vektoren', async () => {
    const { fn } = fakeFetch(() => json([[1, null]]))
    await expect(ollamaEmbedder({ fetch: fn }).embed(['a'], 'passage')).rejects.toThrow(/endlich/)
    const { fn: fn2 } = fakeFetch(() => json([[]]))
    await expect(ollamaEmbedder({ fetch: fn2 }).embed(['a'], 'passage')).rejects.toThrow(/leer/)
  })

  it('ohne Texte kein Aufruf', async () => {
    const { fn, calls } = fakeFetch(() => json([]))
    expect(await ollamaEmbedder({ fetch: fn }).embed([], 'passage')).toEqual([])
    expect(calls).toHaveLength(0)
  })
})
