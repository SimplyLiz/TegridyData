import { expect, test } from 'vitest'
import { PRICE_NEW, PRICE_OLD, testRow, testSegment, testSplit } from './fixture.ts'
import type { AnswerRow, JudgeRow } from './format.ts'
import { CORRECT_PROMPT, type Judge, judgeAnswers, STATUS_PROMPT, SUPPORT_PROMPT } from './judge.ts'
import { answerPromptHash } from './lisapc.ts'
import { chooseSample, renderSample } from './sample.ts'

const split = testSplit()

type Reply = string | Error
/** Antwortet je Prompt der Reihe nach, die letzte Antwort gilt weiter. */
function fakeJudge(replies: { status?: Reply[]; correct?: Reply[]; support?: Reply[] } = {}) {
  const calls: { system: string; user: string }[] = []
  const queues = new Map<string, Reply[]>([
    [STATUS_PROMPT, [...(replies.status ?? ['{"status":"widerspruch"}'])]],
    [CORRECT_PROMPT, [...(replies.correct ?? ['{"grund":"passt","richtig":true}'])]],
    [SUPPORT_PROMPT, [...(replies.support ?? ['{"abschnitte":[{"nr":1,"gestuetzt":true}]}'])]],
  ])
  const judge: Judge = {
    name: 'richter',
    async complete(system, user) {
      calls.push({ system, user })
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

test('der Richter sieht weder Variante noch Lauf, und Soll nur bei der Richtigkeit', async () => {
  const { judge, calls } = fakeJudge()
  await judgeAll(judge, [answer('VARIANTE-X', 987), answer('VARIANTE-Y', 987)])
  expect(calls).toHaveLength(6)
  expect(JSON.stringify(calls)).not.toMatch(/VARIANTE|987|[Vv]ariante/)
  // Gleiche Antwort, gleiche Anfrage, egal aus welcher Variante.
  expect(calls.slice(0, 3)).toEqual(calls.slice(3))
  for (const { system, user } of calls) {
    expect(user.includes('54 oder 62 Euro.')).toBe(system === CORRECT_PROMPT)
  }
})

test('falsche Form wird einmal wiederholt, danach ist es nicht bewertbar', async () => {
  const { judge, calls } = fakeJudge({
    status: ['Ich denke …', '```json\n{"status":"beantwortet"}\n```'],
    correct: ['{"richtig":"vielleicht"}'],
    support: ['{"abschnitte":[{"nr":2,"gestuetzt":true}]}'],
  })
  const [row] = await judgeAll(judge, [answer('A')])
  expect(calls).toHaveLength(6)
  expect(row?.status).toEqual({ ok: true, value: 'beantwortet' })
  expect(row?.correct).toMatchObject({ ok: false, retry: false })
  expect(row?.support).toMatchObject({ ok: false, retry: false })
})

test('Fortsetzen fragt nur nach, was an der Anfrage scheiterte', async () => {
  const first = fakeJudge({ correct: [new Error('fetch failed')], support: ['kaputt'] })
  const rows = await judgeAll(first.judge, [answer('A')])
  expect(rows[0]?.correct).toEqual({ ok: false, reason: 'fetch failed', retry: true })

  const second = fakeJudge()
  const [again] = await judgeAll(second.judge, [answer('A')], rows)
  expect(second.calls.map((c) => c.system)).toEqual([CORRECT_PROMPT])
  expect(again?.correct.ok).toBe(true)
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
      { segment: 0, supported: true },
      { segment: 1, supported: false },
    ],
  })
  expect(calls).toHaveLength(3)
  expect(JSON.stringify(calls)).not.toContain('erfunden')
})

test('Stichprobe: über die Kategorien verteilt, Variante nur im Schlüssel', async () => {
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
  const { markdown, key } = renderSample(split, sample, await judgeAll(fakeJudge().judge, answers))
  expect(markdown).not.toContain('VARIANTE')
  expect(markdown).toContain(PRICE_OLD)
  expect(markdown).not.toContain(PRICE_NEW)
  expect(Object.keys(key)).toEqual(['1', '2', '3', '4'])
  expect(key[1]).toEqual({
    caseId: sample[0]?.caseId,
    variant: sample[0]?.variant,
    run: sample[0]?.run,
  })
})

test('der Prompt-Hash ist stabil und braucht kein Netz', async () => {
  expect(await answerPromptHash('m')).toBe(await answerPromptHash('m'))
  expect(await answerPromptHash('m')).not.toBe(await answerPromptHash('n'))
})
