import { describe, expect, it, vi } from 'vitest'
import type { AnswerEvent } from './model.ts'
import { openAiCompatibleModel } from './openai-compatible.ts'

const request = {
  question: 'Wie viele Tage?',
  history: [{ question: 'Vorher?', answer: 'Ja.' }],
  passages: [{ title: 'Urlaub', headings: ['§ 2'], text: 'Es sind 30 Tage – für alle.' }],
}

function setup(lines: string[], status = 200) {
  const bytes = new TextEncoder().encode(lines.map((l) => `${l}\n\n`).join(''))
  // Kleine Stücke zerreißen Zeilen und Umlaute.
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5))
      controller.close()
    },
  })
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(body, { status }))
  const recordUsage = vi.fn()
  const model = openAiCompatibleModel({
    baseUrl: 'https://modell.test/v1',
    apiKey: 'geheim',
    model: 'test',
    fetch: fetch as unknown as typeof globalThis.fetch,
    recordUsage,
  })
  const collect = async () => {
    const events: AnswerEvent[] = []
    for await (const e of model.answer(request, new AbortController().signal)) events.push(e)
    return events
  }
  return { fetch, recordUsage, collect }
}
const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`
const finish = (reason: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}`

describe('openAiCompatibleModel', () => {
  it('macht aus Tags geprüfte Zitate und zeichnet Tokens auf', async () => {
    const { collect, fetch, recordUsage } = setup([
      ': keep-alive',
      delta('30 Tage für alle.<zitat nr="1">30 Tage –'),
      delta(' für alle</zitat>'),
      finish('stop'),
      'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}',
      'data: [DONE]',
    ])
    expect(await collect()).toEqual([
      { type: 'text', text: '30 Tage für alle.' },
      { type: 'citation', passage: 0, start: 8, end: 26, quoted: '30 Tage – für alle' },
      { type: 'segment_end' },
      { type: 'stop', reason: 'fertig' },
    ])
    expect(recordUsage).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'antwort', inputTokens: 7, outputTokens: 3 }),
    )
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ])
  })

  it('meldet eine abgeschnittene Antwort und lässt bei einem Abbruch das Ende weg', async () => {
    expect((await setup([delta('a'), finish('length')]).collect()).at(-1)).toEqual({
      type: 'stop',
      reason: 'abgeschnitten',
    })
    expect(await setup([delta('a')]).collect()).toEqual([{ type: 'text', text: 'a' }])
  })

  it('wirft bei HTTP-Fehlern und Fehlern im Strom, ohne den Schlüssel zu nennen', async () => {
    await expect(setup([], 503).collect()).rejects.toThrow(/^test: HTTP 503$/)
    await expect(setup(['data: {"error":{"message":"x"}}']).collect()).rejects.toThrow(/Fehler im/)
  })

  describe('searchQuestion', () => {
    const rewrite = (content: string, finish_reason = 'stop') => {
      const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
        Response.json({
          choices: [{ message: { content }, finish_reason }],
          usage: { prompt_tokens: 5, completion_tokens: 2 },
        }),
      )
      const recordUsage = vi.fn()
      const model = openAiCompatibleModel({
        baseUrl: 'https://modell.test/v1',
        apiKey: 'geheim',
        model: 'test',
        fetch: fetch as unknown as typeof globalThis.fetch,
        recordUsage,
      })
      const history = [1, 2, 3, 4].map((n) => ({ question: `F${n}`, answer: 'x'.repeat(2000) }))
      const result = model.searchQuestion?.('Und in Linz?', history, new AbortController().signal)
      return { fetch, recordUsage, result }
    }

    it('schickt die letzten drei Runden gekürzt und zählt die Tokens zur Suche', async () => {
      const { fetch, recordUsage, result } = rewrite(' Wie viel Urlaub gibt es in Linz?\n')
      expect(await result).toBe('Wie viel Urlaub gibt es in Linz?')
      const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))
      const content = body.messages[1].content as string
      expect(content).not.toContain('F1')
      expect(content).toContain('F2')
      expect(content).toMatch(/Letzte Frage: Und in Linz\?$/)
      expect(content.length).toBeLessThan(2000)
      expect(recordUsage).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: 'suche', inputTokens: 5, outputTokens: 2 }),
      )
    })

    it('wirft bei leerer, abgeschnittener oder überlanger Ausgabe', async () => {
      for (const { result } of [rewrite(' '), rewrite('Wie', 'length'), rewrite('x'.repeat(501))])
        await expect(result).rejects.toThrow('keine brauchbare Suchfrage')
    })
  })
})
