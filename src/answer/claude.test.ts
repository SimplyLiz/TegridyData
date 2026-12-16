import { expect, test, vi } from 'vitest'
import { fakeClaude, testBudget } from '../model/claude-fixture.ts'
import { claudeAnswerModel } from './claude.ts'
import type { AnswerEvent } from './model.ts'
import { SYSTEM_PROMPT } from './openai-compatible.ts'

const request = {
  question: 'Wie viele Tage?',
  history: [{ question: 'Vorher?', answer: '' }],
  passages: [{ title: 'Urlaub', headings: ['§ 2'], text: 'Es sind 30 Tage – für alle.' }],
}
const never = new AbortController().signal

function setup(...replies: Parameters<typeof fakeClaude>) {
  const api = fakeClaude(...replies)
  const budget = testBudget()
  const recordUsage = vi.fn()
  const model = claudeAnswerModel({
    model: 'claude-sonnet-5-5',
    apiKey: () => 'k',
    budget,
    useCase: 'antworten',
    recordUsage,
    fetch: api.fetch,
  })
  return { ...api, budget, recordUsage, model }
}

async function collect(events: AsyncIterable<AnswerEvent>): Promise<AnswerEvent[]> {
  const all: AnswerEvent[] = []
  for await (const event of events) all.push(event)
  return all
}

test('macht aus Tags geprüfte Zitate, mit demselben Prompt wie das Entwicklungsmodell', async () => {
  const { model, bodies, recordUsage } = setup({
    text: ['30 Tage für alle.<zitat nr="1">30 Ta', 'ge – für alle</zitat>'],
  })
  expect(await collect(model.answer(request, never))).toEqual([
    { type: 'text', text: '30 Tage für alle.' },
    { type: 'citation', passage: 0, start: 8, end: 26, quoted: '30 Tage – für alle' },
    { type: 'segment_end' },
    { type: 'stop', reason: 'fertig' },
  ])
  expect(bodies[0]).toMatchObject({ system: SYSTEM_PROMPT, max_tokens: 2000 })
  expect(bodies[0].messages.map((m: { role: string }) => m.role)).toEqual([
    'user',
    'assistant',
    'user',
  ])
  // Leere Nachrichten lehnt die API ab.
  expect(bodies[0].messages[1].content).toBe('(leer)')
  expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'antwort' }))
})

test.each([
  ['refusal', 'abgelehnt'],
  ['max_tokens', 'abgeschnitten'],
])('%s endet als %s', async (stopReason, reason) => {
  const { model } = setup({ text: ['Teil'], stopReason })
  expect((await collect(model.answer(request, never))).at(-1)).toEqual({ type: 'stop', reason })
})

test('hört der Leser früher auf, wird trotzdem verbucht', async () => {
  const { model, budget, recordUsage } = setup({ text: ['Erster Satz. ', 'Zweiter Satz.'] })
  for await (const _ of model.answer(request, never)) break
  expect(budget.calls()).toMatchObject([{ status: 'gescheitert', outputTokens: 2000 }])
  expect(recordUsage).toHaveBeenCalledOnce()
})

test('formuliert Folgefragen um und zählt sie zur Suche', async () => {
  const { model, recordUsage } = setup({ text: [' Wie viele ', 'Urlaubstage? '] })
  expect(await model.searchQuestion?.('Und?', request.history, never)).toBe(
    'Wie viele Urlaubstage?',
  )
  expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'suche' }))
})

test('eine abgeschnittene Suchfrage ist keine', async () => {
  const { model } = setup({ text: ['Wie'], stopReason: 'max_tokens' })
  await expect(model.searchQuestion?.('Und?', request.history, never)).rejects.toThrow(/Suchfrage/)
})
