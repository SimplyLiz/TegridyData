import { describe, expect, it, vi } from 'vitest'
import { forAccount } from '../admin/account.ts'
import { AccountLimitError, Budget, BudgetError } from '../admin/budget.ts'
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

  describe('mit Budget', () => {
    const budget = (accountLimitUsd = 1) => {
      const b = new Budget({ path: ':memory:', run: 'test', accountLimitUsd })
      b.release('embeddings', 1)
      return b
    }
    // 0,02 $ je Million Tokens
    const usd = (tokens: number) => (tokens * 0.02) / 1_000_000

    it('rechnet die gemeldeten Tokens gegen Konto und Freigabe ab', async () => {
      const b = budget()
      const t = embedder(good, { budget: b })
      await forAccount('u1', () => t.instance.embed(['äb', 'c'], 'passage'))
      expect(b.accountSpentUsd('u1')).toBeCloseTo(usd(7), 12)
      expect(b.calls()).toMatchObject([{ status: 'fertig', purpose: 'import', inputTokens: 7 }])
    })

    it('geht ohne Freigabe, ohne Konto oder über dem Kontolimit nicht hinaus', async () => {
      const unreleased = new Budget({ path: ':memory:', run: 'test', accountLimitUsd: 1 })
      const t1 = embedder(good, { budget: unreleased })
      await expect(forAccount('u1', () => t1.instance.embed(['a'], 'frage'))).rejects.toThrow(
        BudgetError,
      )
      const t2 = embedder(good, { budget: budget() })
      await expect(t2.instance.embed(['a'], 'frage')).rejects.toThrow(/keinem Konto/)
      // Vier Bytes kosten im schlimmsten Fall mehr als das Limit.
      const t3 = embedder(good, { budget: budget(usd(3)) })
      await expect(forAccount('u1', () => t3.instance.embed(['abcd'], 'frage'))).rejects.toThrow(
        AccountLimitError,
      )
      for (const t of [t1, t2, t3]) expect(t.doFetch).not.toHaveBeenCalled()
    })

    it('zählt ohne gemeldete Tokens den schlimmsten Fall, ein Byte je Token', async () => {
      const b = budget()
      const t = embedder(() => new Response('kaputt', { status: 500 }), { budget: b })
      await expect(forAccount('u1', () => t.instance.embed(['äb'], 'passage'))).rejects.toThrow()
      expect(b.accountSpentUsd('u1')).toBeCloseTo(usd(3), 12)
      expect(b.calls()).toMatchObject([{ status: 'gescheitert' }])
    })
  })
})
