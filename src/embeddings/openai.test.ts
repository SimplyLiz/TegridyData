import { describe, expect, it, vi } from 'vitest'
import type { UsageEvent } from '../admin/usage.ts'
import { type OpenAiOptions, openAiEmbedder } from './openai.ts'

const KEY = 'sk-geheim-1234'

function embedder(reply: (input: string[]) => Response, more: Partial<OpenAiOptions> = {}) {
  const usage: UsageEvent[] = []
  const doFetch = vi.fn<typeof fetch>(async (_url, init) =>
    reply(JSON.parse(String(init?.body)).input),
  )
  const instance = openAiEmbedder({
    model: 'text-embedding-3-small',
    apiKey: () => KEY,
    fetch: doFetch,
    recordUsage: (event) => usage.push(event),
    ...more,
  })
  return { instance, doFetch, usage }
}
const rowsOf = (input: string[]) =>
  input.map((text, index) => ({ index, embedding: [text.length, 1] }))
const good = (input: string[]) =>
  Response.json({ data: rowsOf(input).reverse(), usage: { prompt_tokens: 7 } })

describe('openAiEmbedder', () => {
  it('teilt in Batches, ordnet nach index und zeichnet je Aufruf die Tokens auf', async () => {
    const t = embedder(good, { batchSize: 2 })
    const out = await t.instance.embed(['a', 'bb', 'ccc'], 'passage')
    expect(out.map((v) => v[0])).toEqual([1, 2, 3])
    await t.instance.embed(['a'], 'frage')
    const event = { provider: 'openai', model: 'text-embedding-3-small', inputTokens: 7 }
    expect(t.usage).toEqual([
      { ...event, purpose: 'import' },
      { ...event, purpose: 'import' },
      { ...event, purpose: 'suche' },
    ])
    const [url, init] = t.doFetch.mock.calls[0] ?? []
    expect(url).toBe('https://api.openai.com/v1/embeddings')
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${KEY}`)
  })

  it('fragt den Schlüssel bei jedem Aufruf ab, ohne ihn geht nichts ins Netz', async () => {
    let key: string | null = null
    const t = embedder(good, { apiKey: () => key })
    await expect(t.instance.embed(['a'], 'frage')).rejects.toThrow(/kein lesbarer Schlüssel/)
    expect(t.doFetch).not.toHaveBeenCalled()
    key = KEY
    await expect(t.instance.embed(['a'], 'frage')).resolves.toHaveLength(1)
  })

  it('nennt den Schlüssel in keinem Fehler', async () => {
    const rejected = embedder(() => new Response(`Incorrect API key: ${KEY}`, { status: 401 }))
    await expect(rejected.instance.embed(['a'], 'frage')).rejects.toThrow(/^OpenAI: HTTP 401$/)
    const offline = embedder(() => {
      throw new Error(`Bearer ${KEY}`)
    })
    const error = await offline.instance.embed(['a'], 'frage').catch((e: Error) => e)
    expect(error).toMatchObject({ message: 'OpenAI: nicht erreichbar' })
    expect((error as Error).cause).toBeUndefined()
  })

  it.each([
    ['zu wenige', [{ index: 0, embedding: [1] }], /2 Vektoren erwartet, 1 erhalten/],
    ['doppelter index', [0, 0].map((index) => ({ index, embedding: [1] })), /zuordnen/],
    ['fremder index', [0, 2].map((index) => ({ index, embedding: [1] })), /zuordnen/],
    ['leer', [0, 1].map((index) => ({ index, embedding: [] })), /leer/],
    ['nicht endlich', [0, 1].map((index) => ({ index, embedding: [null] })), /nicht endliche/],
    ['uneinheitlich', [[1], [1, 2]].map((embedding, index) => ({ index, embedding })), /Dimension/],
  ])('lehnt ab: %s, zählt den bezahlten Aufruf aber mit', async (_name, data, message) => {
    const t = embedder(() => Response.json({ data, usage: { prompt_tokens: 3 } }))
    await expect(t.instance.embed(['a', 'b'], 'passage')).rejects.toThrow(message)
    expect(t.usage).toHaveLength(1)
  })
})
