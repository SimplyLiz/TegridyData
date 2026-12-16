import { expect, test, vi } from 'vitest'
import * as z from 'zod'
import type { ClaudeModelName } from './claude.ts'
import { type FakeReply, fakeClaude, testBudget } from './claude-fixture.ts'
import { claudeStructuredModel } from './claude-structured.ts'
import { StructuredModelError } from './structured.ts'

const schema = z.strictObject({
  name: z.string().max(5),
  art: z.enum(['löst ab', 'Vertrag A']).nullable(),
})
const request = { purpose: 'abgleichen', system: 'System', user: 'Nutzer', schema } as const
const never = new AbortController().signal
const good: FakeReply = { text: ['{"name":"Ada",', '"art":"löst ab"}'] }

function setup(
  replies: Parameters<typeof fakeClaude>,
  {
    model = 'claude-haiku-5-5' as ClaudeModelName,
    limitUsd = undefined as number | undefined,
  } = {},
) {
  const api = fakeClaude(...replies)
  const budget = testBudget(limitUsd)
  const recordUsage = vi.fn()
  const log = vi.fn()
  const apiKey = () => 'schluessel'
  const options = {
    model,
    apiKey,
    budget,
    useCase: 'wissen' as const,
    recordUsage,
    log,
    fetch: api.fetch,
  }
  return { ...api, budget, recordUsage, log, model: claudeStructuredModel(options) }
}

async function failure(promise: Promise<unknown>): Promise<StructuredModelError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  )
  if (!(error instanceof StructuredModelError)) throw new Error('StructuredModelError erwartet')
  return error
}

test('schickt Schema und abgeschaltetes Denken, keine temperature', async () => {
  const { model, bodies, requests } = setup([good])
  const { value } = await model.generate(request, never)
  expect(value).toEqual({ name: 'Ada', art: 'löst ab' })
  const [body] = bodies
  expect(body).toMatchObject({
    model: 'claude-haiku-5-5',
    thinking: { type: 'disabled' },
    max_tokens: 8000,
    system: [{ type: 'text', text: 'System' }],
    messages: [{ role: 'user', content: 'Nutzer' }],
  })
  expect(body).not.toHaveProperty('temperature')
  const { format } = body.output_config
  expect(format).toMatchObject({ type: 'json_schema', schema: { additionalProperties: false } })
  // `maxLength` lehnt die API ab, es steht nur noch in der Beschreibung.
  expect(format.schema.properties.name).not.toHaveProperty('maxLength')
  expect(requests[0]?.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/)
  expect(requests[0]?.headers.get('authorization')).toBe('Bearer schluessel')
})

test('Sonnet bekommt between_tools', async () => {
  const { model, bodies } = setup([good], { model: 'claude-sonnet-5-5' })
  await model.generate(request, never)
  expect(bodies[0].thinking).toEqual({ type: 'between_tools' })
  expect(bodies[0].output_config).not.toHaveProperty('effort')
})

test('nur Sonnet denkt, und nur auf Wunsch', async () => {
  const sonnet = setup([good], { model: 'claude-sonnet-5-5' })
  await sonnet.model.generate({ ...request, think: true }, never)
  const [body] = sonnet.bodies
  expect(body).toMatchObject({
    thinking: { type: 'adaptive' },
    max_tokens: 8000,
    output_config: { effort: 'high', format: { type: 'json_schema' } },
  })
  expect(body.system).toEqual([
    { type: 'text', text: 'System\n\nThink the problem through before you answer.' },
  ])
  const haiku = setup([good])
  await haiku.model.generate({ ...request, think: true }, never)
  expect(haiku.bodies[0]).toMatchObject({
    thinking: { type: 'disabled' },
    system: [{ type: 'text', text: 'System' }],
  })
})

test('Kostenansicht, Limit und Ergebnis nennen dieselben Tokens', async () => {
  const reply = { ...good, input: 1000, output: 200, cacheRead: 3000, cacheWrite: 400 }
  const { model, budget, recordUsage } = setup([reply])
  const { usage } = await model.generate(request, never)
  const tokens = {
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 3000,
    cacheWriteTokens: 400,
  }
  expect(usage).toEqual({ calls: 1, ...tokens })
  expect(recordUsage.mock.calls).toEqual([
    [{ purpose: 'abgleichen', provider: 'anthropic', model: 'claude-haiku-5-5', ...tokens }],
  ])
  expect(budget.calls()).toMatchObject([{ status: 'fertig', ...tokens }])
  // 1000 × 0,10 + 200 × 0,50 + 3000 × 0,01 + 400 × 0,125 je Million
  expect(budget.spentUsd()).toBeCloseTo(0.00028, 8)
})

test('cacht erst, wenn Anweisung und Schema wiederkehren', async () => {
  const { model, bodies } = setup([good, good, good])
  await model.generate(request, never)
  await model.generate({ ...request, user: 'anders' }, never)
  await model.generate({ ...request, schema: schema.extend({ neu: z.null().optional() }) }, never)
  const cached = bodies.map((body) => 'cache_control' in body.system[0])
  expect(cached).toEqual([false, true, false])
})

test('berichtigt nur die Großschreibung fester Werte', async () => {
  const { model } = setup([{ text: ['{"name":"ADA","art":"Vertrag a"}'] }])
  expect((await model.generate(request, never)).value).toEqual({ name: 'ADA', art: 'Vertrag A' })
})

test('falsche Form: ein zweiter Versuch, beide werden gezählt', async () => {
  const bad = { text: ['{"name":"zu lang","art":null}'] }
  const { model, bodies, recordUsage } = setup([bad, bad])
  const error = await failure(model.generate(request, never))
  expect(error).toMatchObject({ failure: 'form', usage: { calls: 2, inputTokens: 200 } })
  expect(error.message).not.toContain('zu lang')
  expect(bodies[1].messages.map((m: { role: string }) => m.role)).toEqual([
    'user',
    'assistant',
    'user',
  ])
  expect(recordUsage).toHaveBeenCalledTimes(2)
})

test.each([
  ['refusal', 'abgelehnt'],
  ['max_tokens', 'abgeschnitten'],
])('%s wird %s, ohne zweiten Versuch', async (stopReason, expected) => {
  const { model, bodies, recordUsage } = setup([{ text: ['{'], stopReason }])
  const error = await failure(model.generate(request, never))
  expect(error).toMatchObject({ failure: expected, usage: { calls: 1 } })
  expect(bodies).toHaveLength(1)
  expect(recordUsage).toHaveBeenCalledOnce()
})

test('HTTP-Fehler: das SDK wiederholt, berechnet wird nichts', async () => {
  const { model, bodies, budget } = setup([500, 500, 500])
  const error = await failure(model.generate(request, never))
  expect(error.failure).toBe('anfrage')
  expect(error.message).not.toContain('geheim')
  expect(bodies).toHaveLength(3)
  expect(budget.spentUsd()).toBe(0)
  expect(budget.calls()).toMatchObject([{ status: 'gescheitert' }])
})

test('ein Versuch ohne Antwort zählt im Limit voll', async () => {
  const { model, budget } = setup([new Error('Netz'), good])
  await model.generate(request, never)
  expect(budget.spentUsd()).toBeGreaterThan(0.004)
})

test('bricht der Strom ab, zählt die volle Ausgabe', async () => {
  const { model, budget, recordUsage } = setup([{ ...good, cut: true }])
  const error = await failure(model.generate(request, never))
  expect(error).toMatchObject({ failure: 'anfrage', usage: { inputTokens: 100 } })
  expect(budget.calls()).toMatchObject([{ status: 'gescheitert', outputTokens: 8000 }])
  expect(recordUsage).toHaveBeenCalledOnce()
})

test('am Limit geht nichts hinaus', async () => {
  const { model, bodies, recordUsage } = setup([good], { limitUsd: 0.001 })
  expect((await failure(model.generate(request, never))).failure).toBe('limit')
  expect(bodies).toEqual([])
  expect(recordUsage).not.toHaveBeenCalled()
})

test('nach einem Abbruch geht nichts hinaus', async () => {
  const { model, bodies, budget } = setup([good])
  const error = await failure(model.generate(request, AbortSignal.abort()))
  expect(error.failure).toBe('abgebrochen')
  expect(bodies).toEqual([])
  expect(budget.calls()).toEqual([])
})
