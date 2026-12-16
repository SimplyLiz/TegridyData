import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { CLASSIFY_PROMPT, reconcileClaim } from '../../src/claims/relate.ts'
import { documentsOf, testDocument } from '../../src/claims/relate-fixture.ts'
import {
  checkOutput,
  jsonSchemaOf,
  NO_TOKENS,
  type StructuredModel,
  StructuredModelError,
  type StructuredRequest,
} from '../../src/model/structured.ts'
import { BUNDLE_PROMPT, bundleCall, singleCall } from './bundle.ts'
import { bundlesOf, type ClassifyTask, pairId } from './bundle-data.ts'
import {
  type BundleMeta,
  type BundleRow,
  type Dataset,
  inputHashOf,
  judge,
  openBundleRun,
  readBundleLog,
  renderJudgement,
  runBundles,
  timedFetch,
} from './bundle-runner.ts'

const never = new AbortController().signal
const A = testDocument('a', 'Die Lampe hat 10 Watt. Sie wiegt 2 kg. Sie kostet 5 Euro.', [
  { quote: '10 Watt' },
  { quote: '2 kg', attribute: 'Gewicht' },
  { quote: '5 Euro', attribute: 'Preis' },
])
const B = testDocument('b', 'Die Lampe hat 12 Watt. Sie wiegt 3 kg.', [
  { quote: '12 Watt' },
  { quote: '3 kg', attribute: 'Gewicht', modality: 'vorgeschlagen' },
])
const documents = documentsOf([A, B])
const [a1, a2, a3, b1, b2] = [...A.claims, ...B.claims] as [
  ClassifyTask['claim'],
  ClassifyTask['claim'],
  ClassifyTask['claim'],
  ClassifyTask['claim'],
  ClassifyTask['claim'],
]
const tasks: ClassifyTask[] = [
  { run: 'r', claim: a1, candidates: [b1, b2] },
  { run: 'r', claim: a2, candidates: [b2] },
  { run: 'r', claim: a3, candidates: [b2, b1] },
]
const dataset: Dataset = { name: 'lauf3', documents, tasks }

const entry = (candidate: number, kind: string, quote?: string, place = 1) => ({
  candidate,
  evidence: quote ? [{ place, quote }] : [],
  kind,
  question: null,
})
const parse = (request: StructuredRequest<unknown>, reply: unknown) =>
  checkOutput(JSON.stringify(reply), request.schema)

test('fasst nur Aussagen einer Passage zusammen', () => {
  const other = { ...tasks[0], run: 's' } as ClassifyTask
  expect(bundlesOf([...tasks, other], 2).map((b) => b.length)).toEqual([2, 1, 1])
  expect(() => bundleCall(documents, [...tasks, other])).toThrow('nur eine Passage')
})

test('jeder Kandidat und jede Stelle steht einmal da, jede Aussage nennt ihre Nummern', () => {
  const { request, pairs } = bundleCall(documents, tasks)
  expect(pairs).toBe(5)
  expect(request.user.match(/^Kandidat \d+: /gm)).toEqual(['Kandidat 1: ', 'Kandidat 2: '])
  expect(request.user.match(/^### Stelle \d+/gm)).toEqual(['### Stelle 1', '### Stelle 2'])
  expect(request.user.match(/^Zu beurteilen .*$/gm)).toEqual([
    'Zu beurteilen für Aussage 1: Kandidat 1, 2',
    'Zu beurteilen für Aussage 2: Kandidat 2',
    'Zu beurteilen für Aussage 3: Kandidat 1, 2',
  ])
  expect(request.system).toBe(BUNDLE_PROMPT)
  const kinds = /- gleich: [\s\S]*?- unklar: .*/.exec(CLASSIFY_PROMPT)?.[0]
  expect(BUNDLE_PROMPT).toContain(kinds)
})

test('eine Rückfrage nennt Aussage und Nummer', () => {
  const { request } = bundleCall(documents, tasks)
  const reply = {
    statement1: { unrelated: [1], results: [] },
    statement2: { unrelated: [2], results: [entry(1, 'gleich')] },
    statement3: { unrelated: [2], results: [entry(1, 'gleich'), entry(1, 'unklar')] },
  }
  const checked = parse(request, reply)
  expect(checked.ok ? '' : checked.hint.split('\n')).toEqual([
    'statement1: Aussage 1: Diese Kandidaten fehlen in unrelated und in results: 2',
    'statement2: Aussage 2: Diese Kandidaten gehören nicht zu dieser Aussage, es sind nur 2: 1',
    'statement3: Aussage 3: Diese Kandidaten sind mehrfach eingeordnet, jeder darf nur einmal vorkommen: 1',
  ])
  expect(parse(request, { statement1: reply.statement1 }).ok).toBe(false)
  expect(jsonSchemaOf(request.schema)).toMatchObject({
    required: ['statement1', 'statement2', 'statement3'],
    additionalProperties: false,
  })
})

test('liest Einordnungen und ob die Gegenprüfung folgt', () => {
  const { request, read } = bundleCall(documents, tasks)
  const checked = parse(request, {
    statement1: { unrelated: [], results: [entry(1, 'widerspricht'), entry(2, 'widerspricht')] },
    statement2: { unrelated: [], results: [entry(2, 'löst Kandidat ab')] },
    statement3: {
      unrelated: [],
      results: [entry(1, 'vereinbar', '12 Watt', 2), entry(2, 'vereinbar', 'frei erfunden')],
    },
  })
  if (!checked.ok) throw new Error(checked.hint)
  expect(read(checked.value as never)).toEqual([
    { pair: pairId(a1, b1), kind: 'widerspricht', checked: true },
    // b2 ist nur vorgeschlagen und kann nicht widersprechen.
    { pair: pairId(a1, b2), kind: 'widerspricht', checked: false },
    { pair: pairId(a2, b2), kind: 'löst Kandidat ab', checked: true },
    { pair: pairId(a3, b1), kind: 'vereinbar', checked: false },
    { pair: pairId(a3, b2), kind: 'vereinbar', checked: false },
  ])
})

test('der einzelne Aufruf ist genau der von heute', async () => {
  let seen: StructuredRequest<unknown> | undefined
  const probe: StructuredModel = {
    name: 'x',
    generate(request) {
      seen = request
      return Promise.reject(new StructuredModelError('form', 'stopp', NO_TOKENS))
    },
  }
  const input = { claim: a1, stock: B.claims, documents, relations: [] }
  await expect(reconcileClaim(probe, input, never)).rejects.toThrow('stopp')
  const { request } = singleCall(documents, tasks[0] as ClassifyTask)
  expect(request.system).toBe(seen?.system)
  expect(request.user).toBe(seen?.user)
  expect(jsonSchemaOf(request.schema)).toEqual(seen && jsonSchemaOf(seen.schema))
})

const known = [
  { id: 'echt', dataset: 'lauf3' as const, pair: pairId(a1, b1), expected: 'x', isReal: true },
]
const metaFor = (rounds: number): BundleMeta => ({
  type: 'meta',
  model: 'x',
  size: 3,
  rounds,
  datasets: ['lauf3'],
  inputHash: inputHashOf([dataset], 3),
  known,
  missing: [],
  gitSha: 'x',
  startedAt: 'x',
})

/** Ordnet alles als `kind` ein. `failure` lässt jeden Aufruf im Bündel scheitern. */
function model(kind: string, failure?: 'form' | 'anfrage'): StructuredModel {
  return {
    name: 'x',
    async generate(request, _signal) {
      const isBundle = request.system === BUNDLE_PROMPT
      const usage = { ...NO_TOKENS, calls: 2, inputTokens: 10 }
      if (isBundle && failure) throw new StructuredModelError(failure, 'kaputt', usage)
      const reply = (numbers: number[]) => ({
        unrelated: [],
        results: numbers.map((n) => entry(n, isBundle ? kind : 'widerspricht')),
      })
      const lists = [...request.user.matchAll(/^Zu beurteilen .*: Kandidat (.*)$/gm)].map((m) =>
        (m[1] ?? '').split(', ').map(Number),
      )
      const count = request.user.match(/^Kandidat \d+: /gm)?.length ?? 0
      const value = isBundle
        ? Object.fromEntries(lists.map((list, i) => [`statement${i + 1}`, reply(list)]))
        : reply(Array.from({ length: count }, (_, i) => i + 1))
      return { value: request.schema.parse(value), usage }
    },
  }
}

async function run(m: StructuredModel, rounds = 1, done: BundleRow[] = []): Promise<BundleRow[]> {
  const rows: BundleRow[] = []
  const write = (row: BundleRow) => rows.push(row)
  const deps = { datasets: [dataset], size: 3, rounds, model: m, done, write, signal: never }
  await runBundles(deps)
  return rows
}

test('ein heute gefundener Konflikt, den das Bündel übersieht, verletzt Regel 1', async () => {
  const rows = await run(model('gleich'), 2)
  expect(rows.map((r) => `${r.round} ${r.variant}`)).toEqual([
    ...['1 einzeln', '1 einzeln', '1 einzeln', '1 buendel'],
    ...['2 einzeln', '2 einzeln', '2 einzeln', '2 buendel'],
  ])
  const judged = judge({ meta: metaFor(2), rows })
  expect(judged).toMatchObject({ complete: true, missed: ['echt'], unstable: [] })
  expect(judged.disagreement.lauf3).toMatchObject({
    heute: { kind: 0, checked: 0 },
    zwischen: { kind: 1 },
  })
  expect(judged.cost.einzeln).toMatchObject({ requests: 6, corrections: 6, inputTokens: 60 })
  expect(renderJudgement(metaFor(2), judged)).toContain('im Bündel übersehen: echt')
})

test('eine halbe Runde ergibt kein Urteil, ein gescheiterter Aufruf ist kein übersehener', async () => {
  const good = await run(model('widerspricht'))
  expect(judge({ meta: metaFor(1), rows: good })).toMatchObject({ complete: true, missed: [] })
  expect(judge({ meta: metaFor(1), rows: good.slice(0, -1) }).complete).toBe(false)
  const broken = judge({ meta: metaFor(1), rows: await run(model('gleich', 'form')) })
  expect(broken).toMatchObject({ complete: true, missed: [], failed: { einzeln: 0, buendel: 1 } })
  expect(broken.known[0]?.outcomes.buendel).toEqual(['gescheitert'])
  expect(renderJudgement(metaFor(1), broken)).toContain('Bündel 1, verletzt')
})

test('Fortsetzen wiederholt nur Verbindungsfehler', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'buendel-'))
  onTestFinished(() => rmSync(dir, { recursive: true }))
  const file = (name: string, rows: BundleRow[]) => {
    const path = join(dir, name)
    openBundleRun(path, metaFor(1), false)
    return { path, rows }
  }
  const { appendLine } = await import('../variants/format.ts')
  for (const [failure, again] of [
    ['form', 0],
    ['anfrage', 1],
  ] as const) {
    const { path, rows } = file(failure, await run(model('gleich', failure)))
    for (const row of rows) appendLine(path, row)
    expect(judge(readBundleLog(path)).complete).toBe(failure === 'form')
    const done = openBundleRun(path, metaFor(1), true)
    expect(await run(model('gleich'), 1, done)).toHaveLength(again)
    expect(() => openBundleRun(path, { ...metaFor(1), size: 2 }, true)).toThrow('size anders')
  }
})

test('zählt die Zeiten des Servers über alle Versuche', async () => {
  const body = JSON.stringify({ timings: { prompt_ms: 5, predicted_ms: 7 } })
  const timed = timedFetch(async () => new Response(body))
  await timed.fetch('http://x')
  expect(await (await timed.fetch('http://x')).text()).toBe(body)
  expect(timed.take()).toEqual({ readMs: 10, writeMs: 14 })
  expect(timed.take()).toBeNull()
})
