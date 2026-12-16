import { expect, test } from 'vitest'
import * as z from 'zod'
import { openAiStructuredModel, StructuredModelError } from './structured.ts'

const schema = z.strictObject({ name: z.string().max(5) })
const request = { purpose: 'erschliessen' as const, system: 'System', user: 'Nutzer', schema }
const never = new AbortController().signal

function completion(content: string, finish_reason = 'stop') {
  return Response.json({
    choices: [{ message: { content }, finish_reason }],
    usage: { prompt_tokens: 100, completion_tokens: 20 },
  })
}

/** Antwortet der Reihe nach und merkt sich die Anfragen. */
function setup(...replies: (Response | Error)[]) {
  // biome-ignore lint/suspicious/noExplicitAny: freie Form der Anfrage
  const bodies: any[] = []
  const model = openAiStructuredModel({
    baseUrl: 'http://test/v1',
    apiKey: 'k',
    model: 'qwen',
    fetch: async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      init?.signal?.throwIfAborted()
      const reply = replies.shift()
      if (!reply) throw new Error('zu viele Anfragen')
      if (reply instanceof Error) throw reply
      return reply
    },
  })
  return { model, bodies }
}

async function failure(promise: Promise<unknown>): Promise<StructuredModelError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  if (!(error instanceof StructuredModelError)) throw new Error('StructuredModelError erwartet')
  return error
}

test('schickt Schema und feste Parameter und liefert das geprüfte Objekt', async () => {
  const { model, bodies } = setup(completion('{"name":"Anna"}'))
  const result = await model.generate(request, never)
  expect(result.value).toEqual({ name: 'Anna' })
  expect(result.usage).toMatchObject({ calls: 1, inputTokens: 100, outputTokens: 20 })
  expect(bodies).toEqual([
    {
      model: 'qwen',
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: 8000,
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'ausgabe',
          strict: true,
          schema: {
            type: 'object',
            properties: { name: { type: 'string', maxLength: 5 } },
            required: ['name'],
            additionalProperties: false,
          },
        },
      },
      messages: [
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Nutzer' },
      ],
    },
  ])
})

test('nennt dem Modell beim zweiten Versuch seine Fehler und zählt beide', async () => {
  const { model, bodies } = setup(completion('{"name":"zu lang"}'), completion('{"name":"kurz"}'))
  const result = await model.generate(request, never)
  expect(result.value).toEqual({ name: 'kurz' })
  expect(result.usage).toMatchObject({ calls: 2, inputTokens: 200, outputTokens: 40 })
  expect(bodies[1].messages).toHaveLength(4)
  expect(bodies[1].messages[2]).toEqual({ role: 'assistant', content: '{"name":"zu lang"}' })
  expect(bodies[1].messages[3].content).toContain('name: ')
})

test('gibt nach zwei falschen Ausgaben auf, ohne Inhalte zu nennen', async () => {
  const { model, bodies } = setup(completion('geheim'), completion('{"name":"geheim"}'))
  const error = await failure(model.generate(request, never))
  expect(error.failure).toBe('form')
  expect(error.usage.calls).toBe(2)
  expect(error.message).toContain('name: too_big')
  expect(error.message).not.toContain('geheim')
  expect(bodies).toHaveLength(2)
})

test('nennt bei eigenen Prüfungen, welche anschlug', async () => {
  const { model } = setup(completion('{"name":"Anna"}'), completion('{"name":"Anna"}'))
  const schema = z.object({ name: z.string().refine(() => false, 'Kandidat fehlt: 3') })
  const error = await failure(model.generate({ ...request, schema }, never))
  expect(error.message).toContain('name: Kandidat fehlt: 3')
})

test('wiederholt abgeschnittene Ausgaben nicht, auch wenn sie gültig aussehen', async () => {
  const { model, bodies } = setup(completion('{"name":"Anna"}', 'length'))
  const error = await failure(model.generate(request, never))
  expect(error.failure).toBe('abgeschnitten')
  expect(error.usage.outputTokens).toBe(20)
  expect(bodies).toHaveLength(1)
})

test('denkt nach, wenn die Anfrage es verlangt, und antwortet ohne, wenn das die Ausgabe sprengt', async () => {
  const { model, bodies } = setup(completion('', 'length'), completion('{"name":"Anna"}'))
  const result = await model.generate({ ...request, think: true }, never)
  expect(result.value).toEqual({ name: 'Anna' })
  expect(result.usage.calls).toBe(2)
  expect(bodies).toMatchObject([
    { chat_template_kwargs: { enable_thinking: true }, max_tokens: 16_000 },
    { chat_template_kwargs: { enable_thinking: false }, max_tokens: 8000 },
  ])
})

test('behält den Verbrauch, wenn erst die zweite Anfrage scheitert', async () => {
  const { model } = setup(completion('{}'), new Response('', { status: 500 }))
  const error = await failure(model.generate(request, never))
  expect(error.failure).toBe('anfrage')
  expect(error.usage.calls).toBe(1)
  expect(String(error.cause)).toContain('HTTP 500')
})

test('unterscheidet Abbruch von gescheiterter Anfrage', async () => {
  const { model } = setup()
  const error = await failure(model.generate(request, AbortSignal.abort()))
  expect(error.failure).toBe('abgebrochen')
})

const rejected = () =>
  new Response(
    JSON.stringify({
      error: { code: 'structured_output_failed', message: 'model did not return valid JSON' },
    }),
    { status: 502 },
  )

test('nennt dem Modell auch den Fehler, den der Server in seiner Ausgabe fand', async () => {
  const { model, bodies } = setup(rejected(), completion('{"name":"Anna"}'))
  const { value, usage } = await model.generate(request, never)
  expect(value).toEqual({ name: 'Anna' })
  expect(usage.calls).toBe(2)
  expect(JSON.stringify(bodies[1])).toContain('model did not return valid JSON')
})

test('meldet vom Server verworfene Ausgaben als falsche Form, einen anderen 502 nicht', async () => {
  const twice = await failure(setup(rejected(), rejected()).model.generate(request, never))
  expect(twice.failure).toBe('form')
  const gateway = setup(new Response('Bad Gateway', { status: 502 }))
  expect((await failure(gateway.model.generate(request, never))).failure).toBe('anfrage')
})
