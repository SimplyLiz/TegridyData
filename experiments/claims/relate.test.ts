import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { StructuredModel } from '../../src/model/structured.ts'
import { fakeStructuredModel } from '../../src/model/structured-fixture.ts'
import { PRICE_NEW, PRICE_OLD, testSplit } from '../variants/fixture.ts'
import { appendLine } from '../variants/format.ts'
import { inputDocuments, type Log, passageKey } from './format.ts'
import { type RelateMeta, readRelateLog, relateInput, relateInputHash } from './relate-format.ts'
import { openRelateRun, passageSimilarity, runRelations } from './relate-runner.ts'

const documents = inputDocuments(testSplit())
const usage = { calls: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
const log: Log = {
  meta: {
    type: 'meta',
    model: 'x',
    extractVersion: 'x',
    inputHash: 'x',
    gitSha: 'x',
    startedAt: 'x',
  },
  attempts: [],
  rows: new Map(
    documents.flatMap(({ path, text, passages }) =>
      passages.map((p) => [
        passageKey(path, p),
        {
          type: 'passage' as const,
          document: path,
          discarded: [],
          error: null,
          usage,
          ms: 1,
          start: p.start,
          end: p.end,
          claims: [PRICE_OLD, PRICE_NEW]
            .filter((quote) => text.includes(quote))
            .map((quote) => ({
              subject: 'Monitor',
              attribute: 'Preis',
              value: quote,
              unit: null,
              basis: null,
              negated: false,
              modality: 'gilt' as const,
              scope: null,
              period: null,
              start: text.indexOf(quote),
              end: text.indexOf(quote) + quote.length,
              supported: 'ungeprüft' as const,
            })),
        },
      ]),
    ),
  ),
}
const input = relateInput(documents, log)
const meta: RelateMeta = {
  type: 'meta',
  model: 'attrappe',
  embedder: 'attrappe',
  relateVersion: 'v1',
  inputHash: relateInputHash(input),
  claims: 'aussagen.jsonl',
  gitSha: 'abc',
  startedAt: '2026-01-01T00:00:00Z',
}

const conflicting = () =>
  fakeStructuredModel(({ user }) =>
    user.includes('### Aussagen ')
      ? {
          supported1: true,
          supported2: true,
          sameAttribute: true,
          evidence: [],
          verdict: 'widerspricht',
          current: null,
          extent: 'ganz',
          question: null,
        }
      : {
          unrelated: [],
          results: [{ candidate: 1, evidence: [], kind: 'widerspricht', question: null }],
        },
  )

function logPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'paare-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'lauf.jsonl')
}

async function run(
  path: string,
  model: StructuredModel,
  { resume = false, signal = new AbortController().signal } = {},
) {
  const done = openRelateRun(path, meta, resume)
  const similarity = () => null
  await runRelations({
    input,
    model,
    similarity,
    done,
    signal,
    write: (row) => appendLine(path, row),
  })
  return readRelateLog(path)
}

test('ordnet Paare ein und setzt fort, ohne Fertiges zu wiederholen', async () => {
  const path = logPath()
  const broken: StructuredModel = {
    name: 'attrappe',
    generate: () => Promise.reject(new Error('Ausfall')),
  }
  const first = await run(path, broken)
  expect([...first.rows.values()].map((r) => r.error)).toEqual([null, 'Ausfall'])
  const model = conflicting()
  const second = await run(path, model, { resume: true })
  expect(model.requests).toHaveLength(2)
  expect([...second.rows.values()].flatMap((r) => r.relations.map((x) => x.kind))).toEqual([
    'widerspricht',
  ])
  await run(path, model, { resume: true })
  expect(model.requests).toHaveLength(2)
  expect(() => openRelateRun(path, { ...meta, relateVersion: 'v2' }, true)).toThrow('Prompts')
})

test('ein Abbruch hinterlässt keine Zeile für die laufende Aussage', async () => {
  const stop = new AbortController()
  const model = fakeStructuredModel(() => {
    stop.abort()
    return {
      unrelated: [],
      results: [{ candidate: 1, evidence: [], kind: 'gleich', question: null }],
    }
  })
  const { rows } = await run(logPath(), model, { signal: stop.signal })
  expect(rows.size).toBe(1)
})

test('nimmt keine unvollständigen Aussagen', () => {
  const [key = ''] = log.rows.keys()
  const rows = new Map([...log.rows].filter(([k]) => k !== key))
  expect(() => relateInput(documents, { ...log, rows })).toThrow('1 Passagen nicht erschlossen')
})

test('die Ähnlichkeit ist der Kosinus der Passagen', async () => {
  const similarity = await passageSimilarity(input.documents, {
    model: 'attrappe',
    embed: async (texts) =>
      texts.map((t) => Float32Array.from(t.includes('Monitor') ? [2, 0] : [0, 3])),
  })
  const [x, y] = input.claims
  if (!x || !y) throw new Error('Aussagen fehlen')
  expect(similarity(x, y)).toBeCloseTo(1)
  expect(similarity(x, { documentTextId: 'test/urlaub.md', passageStart: 0 })).toBeCloseTo(0)
})
