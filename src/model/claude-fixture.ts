/** Nachgeahmte Claude-API für Tests: antwortet als Ereignisstrom und merkt sich die Anfragen. */
import { Budget, LIMIT_USD, USE_CASES } from '../admin/budget.ts'

export interface FakeReply {
  /** Textstücke. */
  text: string[]
  stopReason?: string
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  /** Endet nach dem Text, ohne Grund und ohne Schlusszahlen. */
  cut?: boolean
}

function stream(reply: FakeReply): Response {
  const usage = {
    input_tokens: reply.input ?? 100,
    cache_read_input_tokens: reply.cacheRead ?? 0,
    cache_creation_input_tokens: reply.cacheWrite ?? 0,
  }
  const events: { type: string; [key: string]: unknown }[] = [
    {
      type: 'message_start',
      message: {
        id: 'msg_1',
        type: 'message',
        role: 'assistant',
        model: 'x',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { ...usage, output_tokens: 1 },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ...reply.text.map((text) => ({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    })),
    ...(reply.cut
      ? []
      : [
          { type: 'content_block_stop', index: 0 },
          {
            type: 'message_delta',
            delta: { stop_reason: reply.stopReason ?? 'end_turn', stop_sequence: null },
            usage: { ...usage, output_tokens: reply.output ?? 20 },
          },
          { type: 'message_stop' },
        ]),
  ]
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

/** `Error`: keine Antwort. Zahl: HTTP-Status. Antwortet der Reihe nach. */
export function fakeClaude(...replies: (FakeReply | Error | number)[]) {
  // biome-ignore lint/suspicious/noExplicitAny: freie Form der Anfrage
  const bodies: any[] = []
  const requests: { url: string; headers: Headers }[] = []
  const fake = async (url: unknown, init?: RequestInit): Promise<Response> => {
    init?.signal?.throwIfAborted()
    bodies.push(JSON.parse(String(init?.body)))
    requests.push({ url: String(url), headers: new Headers(init?.headers) })
    const reply = replies.shift()
    if (reply === undefined) throw new Error('zu viele Anfragen')
    if (reply instanceof Error) throw reply
    if (typeof reply === 'number') {
      const error = { type: 'error', error: { type: 'api_error', message: 'geheimer Inhalt' } }
      // Ohne Wartezeit, damit die Wiederholungen des SDK den Test nicht aufhalten.
      return Response.json(error, { status: reply, headers: { 'retry-after-ms': '1' } })
    }
    return stream(reply)
  }
  return { fetch: fake as typeof fetch, bodies, requests }
}

export function testBudget(limitUsd = LIMIT_USD): Budget {
  const budget = new Budget({ path: ':memory:', run: 'test', limitUsd })
  for (const useCase of USE_CASES) budget.release(useCase, limitUsd)
  return budget
}
