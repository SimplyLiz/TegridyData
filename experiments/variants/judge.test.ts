import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { PRICE_NEW, PRICE_OLD, testRow, testSegment, testSplit } from './fixture.ts'
import {
  type AnswerRow,
  type Criterion,
  isCorrect,
  type JudgeRow,
  readJudgements,
} from './format.ts'
import {
  CONCLUSION_PROMPT,
  type Judge,
  type JudgeRequest,
  judgeAnswers,
  LIMITS_PROMPT,
  MISSING_PROMPT,
  openAiCompatibleJudge,
  STATUS_PROMPT,
  SUPPORT_PROMPT,
  WRONG_PROMPT,
} from './judge.ts'
import { answerPromptHash } from './lisapc.ts'
import { chooseSample, renderSample } from './sample.ts'

const split = testSplit()

type Reply = string | Error
/** Antwortet je Prompt der Reihe nach, die letzte Antwort gilt weiter. */
function fakeJudge(replies: Partial<Record<Criterion, Reply[]>> = {}) {
  const calls: JudgeRequest[] = []
  const queues = new Map<string, Reply[]>([
    [STATUS_PROMPT, [...(replies.status ?? ['{"status":"widerspruch"}'])]],
    [MISSING_PROMPT, [...(replies.missing ?? ['{"fehlend":[]}'])]],
    [WRONG_PROMPT, [...(replies.wrong ?? ['{"falsch":[]}'])]],
    [LIMITS_PROMPT, [...(replies.limits ?? ['{"grund":"","beachtet":"nicht zutreffend"}'])]],
    [CONCLUSION_PROMPT, [...(replies.conclusion ?? ['{"grund":"passt","zulaessig":true}'])]],
    [SUPPORT_PROMPT, [...(replies.support ?? ['{"abschnitte":[{"nr":1,"gestuetzt":"ja"}]}'])]],
  ])
  const judge: Judge = {
    name: 'richter',
    async complete(request) {
      const { system } = request
      calls.push(request)
      const queue = queues.get(system) ?? []
      const reply = (queue.length > 1 ? queue.shift() : queue[0]) as Reply
      if (reply instanceof Error) throw reply
      return reply
    },
  }
  return { judge, calls }
}

async function judgeAll(judge: Judge, answers: AnswerRow[], previous: JudgeRow[] = []) {
  const rows: JudgeRow[] = []
  const signal = new AbortController().signal
  await judgeAnswers({ split, judge, answers, previous, write: (r) => rows.push(r), signal })
  return rows
}

const answer = (variant: string, run = 1) =>
  testRow({
    caseId: 'preis',
    variant,
    run,
    segments: [testSegment(split, '54 Euro.', 'test/alt.md', PRICE_OLD)],
  })

test('der Richter sieht weder Variante noch Lauf, das Soll nicht bei Status und Stützung', async () => {
  const { judge, calls } = fakeJudge()
  await judgeAll(judge, [answer('VARIANTE-X', 987), answer('VARIANTE-Y', 987)])
  expect(calls).toHaveLength(12)
  expect(JSON.stringify(calls.map((c) => [c.system, c.user]))).not.toMatch(/987|[Vv]ariante/i)
  // Gleiche Antwort, gleiche Anfrage, egal aus welcher Variante.
  expect(calls.slice(0, 6)).toEqual(calls.slice(6))
  for (const { system, user } of calls) {
    expect(user.includes('54 oder 62 Euro.')).toBe(
      ![STATUS_PROMPT, SUPPORT_PROMPT].includes(system),
    )
    // Bei Fehlendem und Einschränkungen zählt nur, was die Antwort selbst sagt.
    const withQuotes = [WRONG_PROMPT, CONCLUSION_PROMPT, SUPPORT_PROMPT].includes(system)
    expect(user.includes(PRICE_OLD)).toBe(withQuotes)
  }
})

test('„richtig“ folgt aus den Teilurteilen', async () => {
  const correct = async (replies: Partial<Record<Criterion, Reply[]>>) => {
    const [row] = await judgeAll(fakeJudge(replies).judge, [answer('A')])
    return isCorrect(row as JudgeRow, 'widerspruch')
  }
  expect(await correct({})).toBe(true)
  expect(await correct({ limits: ['{"grund":"","beachtet":"ja"}'] })).toBe(true)
  // Die Stützung ist ein eigener Messwert.
  expect(await correct({ support: ['{"abschnitte":[{"nr":1,"gestuetzt":"nein"}]}'] })).toBe(true)
  const excluding: Partial<Record<Criterion, Reply[]>>[] = [
    { status: ['{"status":"beantwortet"}'] },
    { missing: ['{"fehlend":["der zweite Preis"]}'] },
    { wrong: ['{"falsch":["erfundener Widerspruch"]}'] },
    { limits: ['{"grund":"","beachtet":"nein"}'] },
    { conclusion: ['{"grund":"","zulaessig":false}'] },
  ]
  for (const replies of excluding) expect(await correct(replies)).toBe(false)
  for (const name of ['status', 'missing', 'wrong', 'limits', 'conclusion'] as const) {
    expect(await correct({ [name]: ['kaputt'] })).toBeNull()
    const other = excluding.find((e) => !(name in e))
    expect(await correct({ ...other, [name]: ['kaputt'] })).toBe(false)
  }
})

test('die Anfrage verlangt die Form als JSON-Schema', async () => {
  const bodies: {
    response_format: { type: string; json_schema: Record<string, unknown> }
  }[] = []
  const judge = openAiCompatibleJudge({
    baseUrl: 'http://ungenutzt',
    apiKey: '',
    model: 'm',
    fetch: async (_, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return Response.json({ choices: [{ message: { content: '{"status":"widerspruch"}' } }] })
    },
  })
  const [row] = await judgeAll(judge, [answer('A')])
  expect(row?.status).toEqual({ ok: true, value: 'widerspruch' })
  // Auch mit Schema prüft zod: Die falsche Form wird wiederholt und ist dann nicht bewertbar.
  expect(row?.missing).toMatchObject({ ok: false, retry: false })
  expect(bodies).toHaveLength(11)
  expect(bodies[0]?.response_format).toMatchObject({
    type: 'json_schema',
    json_schema: {
      name: 'status',
      strict: true,
      schema: { type: 'object', required: ['status'], additionalProperties: false },
    },
  })
})

test('vom Server verworfene Ausgabe ist falsche Form, ein anderer 502 eine gescheiterte Anfrage', async () => {
  const judgeWith = (reply: () => Response) => {
    const prompts: string[] = []
    const judge = openAiCompatibleJudge({
      baseUrl: 'http://ungenutzt',
      apiKey: '',
      model: 'm',
      fetch: async (_, init) => {
        prompts.push(JSON.parse(String(init?.body)).messages[1].content)
        return reply()
      },
    })
    return { judge, prompts }
  }
  const error = { code: 'structured_output_failed', message: 'not valid JSON' }
  const rejected = judgeWith(() => Response.json({ error }, { status: 502 }))
  const [row] = await judgeAll(rejected.judge, [answer('A')])
  expect(row?.status).toMatchObject({ ok: false, retry: false })
  expect(rejected.prompts[1]).not.toBe(rejected.prompts[0])
  expect(rejected.prompts[1]).toContain(rejected.prompts[0])

  const gateway = judgeWith(() => new Response('Bad Gateway', { status: 502 }))
  const [open] = await judgeAll(gateway.judge, [answer('A')])
  expect(open?.status).toEqual({ ok: false, reason: 'm: HTTP 502', retry: true })
})

test('alte Urteilsdateien scheitern mit verständlicher Meldung', () => {
  const dir = mkdtempSync(join(tmpdir(), 'everlast-urteile-'))
  try {
    const path = join(dir, 'alt.jsonl')
    const meta = { type: 'meta', judge: 'r', promptHash: 'p', answers: 'a', startedAt: '' }
    writeFileSync(path, `${JSON.stringify(meta)}\n{"type":"urteil"}\n`)
    expect(() => readJudgements(path)).toThrow(/älteren Fassung des Richters.*neu bewerten/)
    writeFileSync(path, `${JSON.stringify({ ...meta, format: 2 })}\n`)
    expect(readJudgements(path).rows).toEqual([])
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('falsche Form wird einmal wiederholt, danach ist es nicht bewertbar', async () => {
  const { judge, calls } = fakeJudge({
    status: ['Ich denke …', '```json\n{"status":"beantwortet"}\n```'],
    conclusion: ['{"grund":"","zulaessig":"vielleicht"}'],
    support: ['{"abschnitte":[{"nr":2,"gestuetzt":"ja"}]}'],
  })
  const [row] = await judgeAll(judge, [answer('A')])
  expect(calls).toHaveLength(9)
  expect(row?.status).toEqual({ ok: true, value: 'beantwortet' })
  expect(row?.conclusion).toMatchObject({ ok: false, retry: false })
  expect(row?.support).toMatchObject({ ok: false, retry: false })
})

test('Fortsetzen fragt nur nach, was an der Anfrage scheiterte', async () => {
  const first = fakeJudge({ wrong: [new Error('fetch failed')], support: ['kaputt'] })
  const rows = await judgeAll(first.judge, [answer('A')])
  expect(rows[0]?.wrong).toEqual({ ok: false, reason: 'fetch failed', retry: true })

  const second = fakeJudge()
  const [again] = await judgeAll(second.judge, [answer('A')], rows)
  expect(second.calls.map((c) => c.system)).toEqual([WRONG_PROMPT])
  expect(again?.wrong.ok).toBe(true)
  expect(await judgeAll(second.judge, [answer('A')], [again as JudgeRow])).toEqual([])
})

test('Segmente mit nur ungültigen Zitaten gelten ohne Nachfrage als nicht gestützt', async () => {
  const invalid = { document: null, start: null, end: null, quoted: 'erfunden', valid: false }
  const { judge, calls } = fakeJudge()
  const [row] = await judgeAll(judge, [
    testRow({
      caseId: 'preis',
      variant: 'A',
      segments: [
        testSegment(split, '54 Euro.', 'test/alt.md', PRICE_OLD),
        { text: ' Oder 99.', citations: [invalid] },
        testSegment(split, ' Ohne Zitat.'),
      ],
    }),
    testRow({ caseId: 'preis', variant: 'B', error: 'gescheitert' }),
  ])
  expect(row?.support).toEqual({
    ok: true,
    value: [
      { segment: 0, supported: 'ja' },
      { segment: 1, supported: 'nein' },
    ],
  })
  expect(calls).toHaveLength(6)
  expect(JSON.stringify(calls)).not.toContain('erfunden')
})

test('Stichprobe: über die Kategorien verteilt, Variante und Urteile nur im Schlüssel', async () => {
  const answers = ['VARIANTE-X', 'VARIANTE-Y'].flatMap((variant) => [
    ...[1, 2, 3].map((run) => answer(variant, run)),
    testRow({
      caseId: 'kantine',
      category: 'nicht-beantwortbar',
      variant,
      segments: [testSegment(split, 'Steht nicht da.')],
    }),
    testRow({ caseId: 'preis-alt', category: 'scheinwiderspruch', variant, error: 'weg' }),
  ])
  const sample = chooseSample(answers, 4)
  expect(sample.map((a) => a.category).sort()).toEqual([
    'nicht-beantwortbar',
    'nicht-beantwortbar',
    'widerspruch',
    'widerspruch',
  ])
  expect(chooseSample(answers, 20)).toHaveLength(8)
  const render = async (replies?: Partial<Record<Criterion, Reply[]>>) =>
    renderSample(split, sample, await judgeAll(fakeJudge(replies).judge, answers))
  const { markdown, key } = await render()
  // Andere Urteile, gleiche Stichprobe: Sie verrät nichts vom Richter.
  const other = await render({
    status: ['{"status":"beantwortet"}'],
    missing: ['{"fehlend":["URTEIL"]}'],
    wrong: ['{"falsch":["URTEIL"]}'],
    limits: ['{"grund":"URTEIL","beachtet":"nein"}'],
    conclusion: ['kaputt'],
    support: ['kaputt'],
  })
  expect(other.markdown).toBe(markdown)
  expect(other.key[1]).toMatchObject({
    correct: false,
    judge: { missing: { ok: true, value: ['URTEIL'] }, support: { ok: false } },
  })
  expect(markdown).not.toContain('VARIANTE')
  expect(markdown).toContain(PRICE_OLD)
  expect(markdown).not.toContain(PRICE_NEW)
  expect(Object.keys(key)).toEqual(['1', '2', '3', '4'])
  expect(key[1]).toMatchObject({
    caseId: sample[0]?.caseId,
    variant: sample[0]?.variant,
    run: sample[0]?.run,
  })
})

test('der Prompt-Hash ist stabil und braucht kein Netz', async () => {
  expect(await answerPromptHash('m')).toBe(await answerPromptHash('m'))
  expect(await answerPromptHash('m')).not.toBe(await answerPromptHash('n'))
})
