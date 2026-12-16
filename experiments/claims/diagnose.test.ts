import { expect, test } from 'vitest'
import type { RelateClaim, RelateDocuments } from '../../src/claims/candidates.ts'
import { RELATE_VERSION } from '../../src/claims/relate.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { FAKE_USAGE, fakeStructuredModel } from '../../src/model/structured-fixture.ts'
import type { CheckCase } from './check-pairs.ts'
import { type CheckRow, requestOf, runChecks } from './check-runner.ts'
import {
  type ClassifyCase,
  classify,
  claudeThinking,
  count,
  outcome,
  promptOf,
  type Reply,
  thinkingFetch,
  unstable,
  withVariant,
} from './diagnose.ts'

const never = new AbortController().signal

const texts = {
  a: 'Neu\n\nDer Preis beträgt 62 Euro.',
  b: 'Alt\n\nDer Preis beträgt 54 Euro.',
  register: 'Register\n\nDie Kennung X bezeichnet den Preis.',
}
const documents: RelateDocuments = new Map(
  Object.entries(texts).map(([id, text]) => {
    const start = text.indexOf('\n\n') + 2
    const passages = [
      { start: 0, end: start, headings: [] },
      { start, end: text.length, headings: ['Abschnitt'] },
    ]
    return [id, { title: id, date: null, text, passages }]
  }),
)
const claim = (id: 'a' | 'b', value: string): RelateClaim => ({
  id,
  documentTextId: id,
  passageStart: 5,
  start: 5,
  end: texts[id].length,
  subject: 'Monitor',
  attribute: 'Preis',
  value,
  unit: 'Euro',
  basis: null,
  negated: false,
  modality: 'gilt',
  scope: null,
  period: null,
  supported: 'ungeprüft',
})
const pair: CheckCase = {
  id: 'preis',
  origin: 'stress',
  expected: { kind: 'widerspricht', winner: null },
  note: '',
  claims: [claim('a', '62'), claim('b', '54')],
  documents,
  refs: [],
  proof: null,
}
const verdict = {
  supported1: true,
  supported2: true,
  sameAttribute: true,
  evidence: [],
  verdict: 'widerspricht',
  current: null,
  extent: 'ganz',
  question: null,
}

// Der Versuch darf die App nicht ändern. Ändert sie sich gewollt, gehört der Wert hier angepasst.
test('der Stand des Abgleichs ist der, den die Diagnose gemessen hat', () => {
  expect(RELATE_VERSION).toBe('e910e39468cbc7e87331028b33d321a377ad4b99a6d22d399911b87b83f232ce')
})

test('V0 ist die Anfrage der App, V1 ändert nur die Zeile zu „löst ab“', async () => {
  const request = await requestOf(pair)
  const sent = async (variant: 'V0' | 'V1') => {
    const model = fakeStructuredModel(() => verdict)
    const deps = { pairs: [pair], write: () => {}, signal: never }
    await runChecks({ ...deps, model: withVariant(model, variant) })
    return model.requests[0]
  }
  const [v0, v1] = [await sent('V0'), await sent('V1')]
  expect([v0?.system, v0?.user]).toEqual([request.system, request.user])
  expect(v1?.user).toBe(request.user)
  const lines = request.system.split('\n')
  const changed = (v1?.system ?? '').split('\n').filter((line, i) => line !== lines[i])
  expect(changed).toHaveLength(1)
  expect(changed[0]).toMatch(/^- löst ab: beide Aussagen beantworten dieselbe Sachfrage/)
  expect(() => promptOf('V1', 'ein anderer Prompt')).toThrow('nicht genau einmal')
})

test('Thinking steht nur mit Schalter in der Anfrage, der Adapter der App schaltet es aus', async () => {
  const bodies: Record<string, unknown>[] = []
  const seen: Reply[] = []
  const server = (async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)))
    const message = { content: JSON.stringify(verdict), reasoning_content: 'hm' }
    return Response.json({ choices: [{ message, finish_reason: 'stop' }] })
  }) as typeof fetch
  for (const doFetch of [
    server,
    thinkingFetch(false, (r) => seen.push(r), server),
    thinkingFetch(true, (r) => seen.push(r), server),
  ]) {
    const options = { baseUrl: 'http://test', apiKey: 'x', model: 'qwen', fetch: doFetch }
    const model = openAiStructuredModel(options)
    await runChecks({ pairs: [pair], model, write: () => {}, signal: never })
  }
  const [app, off, on] = bodies
  expect(app?.chat_template_kwargs).toEqual({ enable_thinking: false })
  expect(off).toEqual(app)
  expect(on).toEqual({ ...app, chat_template_kwargs: { enable_thinking: true } })
  expect(seen[1]).toEqual({
    finish: 'stop',
    reasoningChars: 2,
    contentChars: JSON.stringify(verdict).length,
  })
})

const row = (pairId: string, fields: Partial<CheckRow>): CheckRow => ({
  type: 'gegenpruefung',
  model: 'qwen',
  pairId,
  origin: 'stress',
  expected: 'ohne Bezug',
  result: 'ohne Bezug',
  beforeRules: 'ohne Bezug',
  rightWinner: null,
  rightWinnerBeforeRules: null,
  sameAttribute: true,
  supported: ['ja', 'ja'],
  question: null,
  error: null,
  usage: FAKE_USAGE,
  ms: 1,
  ...fields,
})

test('zählt falsche, verlorene und vertauschte Ergebnisse vor und nach den Regeln', () => {
  const rows = [
    row('schein', { beforeRules: 'löst ab' }),
    row('schein', { beforeRules: 'löst ab', result: 'löst ab' }),
    row('verloren', { expected: 'widerspricht', beforeRules: 'widerspricht' }),
    row('offen', { expected: 'löst ab', beforeRules: 'unklar', result: 'unklar' }),
    row('vertauscht', {
      expected: 'löst ab',
      beforeRules: 'löst ab',
      result: 'löst ab',
      rightWinner: false,
      rightWinnerBeforeRules: false,
    }),
    row('strittig', { expected: 'strittig', result: 'löst ab', beforeRules: 'löst ab' }),
    row('kaputt', { expected: 'löst ab', result: null, beforeRules: null, error: 'Form' }),
  ]
  const rest = { lostReplacements: 1, wrongDirection: 1 }
  expect(count(rows, 'beforeRules')).toEqual({
    falseConflicts: 2,
    falseReplacements: 2,
    lostConflicts: 0,
    ...rest,
  })
  expect(count(rows, 'result')).toEqual({
    falseConflicts: 1,
    falseReplacements: 1,
    lostConflicts: 1,
    ...rest,
  })
  expect(unstable(rows)).toEqual(['schein'])
  expect(outcome(rows.slice(4, 5))).toBe('löst ab (falsche Seite)')
})

test('die Einordnung endet nach der ersten Antwort, das Register ist eine weitere Stelle', async () => {
  const model = fakeStructuredModel(() => ({
    unrelated: [],
    results: [{ candidate: 1, kind: 'widerspricht', evidence: [], question: null }],
  }))
  const c: ClassifyCase = {
    id: 'fall',
    claim: pair.claims[0],
    candidates: [pair.claims[1]],
    targets: [{ pairId: 'ziel', claimId: 'b', expected: 'Konflikt' }],
    documents,
    register: { documentTextId: 'register', passageStart: 10 },
  }
  const without = await classify(model, c, false, never)
  await classify(model, c, true, never)
  expect(without).toMatchObject({ error: null, targets: [{ kind: 'widerspricht' }], others: [] })
  expect(model.requests).toHaveLength(2)
  const [first, second] = model.requests.map((r) => r.user)
  expect(first).not.toContain('Kennung X')
  expect(second?.startsWith(`${first}\n\n### Stelle 3 `)).toBe(true)
  expect(second).toContain(
    'Dokumentanfang:\nRegister\n\n\nÜberschriften: Abschnitt\nText:\nDie Kennung X bezeichnet den Preis.',
  )
})

test('V2 ändert zusätzlich nur die Zeile zu `sameAttribute`', async () => {
  const { system } = await requestOf(pair)
  const [v1, v2] = [promptOf('V1', system).split('\n'), promptOf('V2', system).split('\n')]
  const changed = v2.filter((line, i) => line !== v1[i])
  expect(v2).toHaveLength(v1.length)
  expect(changed).toHaveLength(1)
  expect(changed[0]).toMatch(/^sameAttribute: .*Eine Ablösung macht verschiedene Fragen nicht/)
})

test('Claude mit Thinking: ändert nur Thinking und Effort und liest den Strom mit', async () => {
  const events = [
    { type: 'message_start', message: { model: 'claude-sonnet-5-5' } },
    { type: 'content_block_start', content_block: { type: 'thinking' } },
    { type: 'content_block_start', content_block: { type: 'text' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: '{}' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } },
  ]
  const bodies: Record<string, unknown>[] = []
  const claude = claudeThinking(async (_, init) => {
    bodies.push(JSON.parse(String(init?.body)))
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))
  })
  const before = {
    max_tokens: 8000,
    thinking: { type: 'between_tools' },
    output_config: { format: 1 },
  }
  const systems: string[] = []
  const model = claude.wrap({
    name: 'm',
    async generate<T>(request: { system: string }) {
      systems.push(request.system)
      const response = await claude.fetch('http://x', { body: JSON.stringify(before) })
      await response.text()
      return { value: null as T, usage: FAKE_USAGE }
    },
  })
  await model.generate({ system: 'S' } as never, never)
  expect(systems[0]).toBe('S\n\nThink the problem through before you answer.')
  expect(bodies).toEqual([
    {
      max_tokens: 8000,
      thinking: { type: 'adaptive' },
      output_config: { format: 1, effort: 'high' },
    },
  ])
  expect(claude.take()).toMatchObject([
    {
      finish: 'end_turn',
      claude: { blocks: ['thinking', 'text'], model: 'claude-sonnet-5-5', text: '{}' },
    },
  ])
  expect(claude.take()).toEqual([])
})
