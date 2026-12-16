import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { Split } from '../../evals/load.ts'
import type { AnswerEvent } from '../../src/answer/model.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import { fakeEmbedder } from '../../src/server/test-setup.ts'
import { type Corpus, prepareCorpus } from './corpus.ts'
import { fakeModel, PRICE_OLD, testMeta, testSplit } from './fixture.ts'
import { allCases, appendLine, readAnswers } from './format.ts'
import { type ModelFactory, openRun, pickCases, runVariants, spread } from './runner.ts'
import { VARIANTS } from './variants.ts'

const ANSWER: AnswerEvent[] = [
  { type: 'text', text: 'Antwort.' },
  { type: 'stop', reason: 'fertig' },
]

async function corpusOf(split: Split, embedder: Embedder = fakeEmbedder()): Promise<Corpus> {
  const corpus = await prepareCorpus(split, embedder)
  onTestFinished(() => corpus.close())
  return corpus
}

function logPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'varianten-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'lauf.jsonl')
}

function passagesOf(split: Split, corpus: Corpus, caseId: string, variant: string) {
  const c = allCases(split).find((x) => x.id === caseId)
  const find = VARIANTS.get(variant)
  if (!c || !find) throw new Error('fehlt')
  return corpus.forCase(c, () => find(c, corpus))
}

async function run(
  split: Split,
  path: string,
  createModel: ModelFactory,
  options: { resume?: boolean; signal?: AbortSignal; corpus?: Corpus } = {},
) {
  const runOptions = { variants: ['A', 'B'], runs: 1, caseIds: allCases(split).map((c) => c.id) }
  const done = openRun(path, testMeta(split, runOptions), options.resume ?? false)
  await runVariants({
    split,
    corpus: options.corpus ?? (await corpusOf(split)),
    createModel,
    options: runOptions,
    done,
    write: (row) => appendLine(path, row),
    signal: options.signal ?? new AbortController().signal,
  })
  return readAnswers(path)
}

test('A liefert alle aktiven Dokumente vollständig in fester Reihenfolge', async () => {
  const split = testSplit()
  const corpus = await corpusOf(split)
  const all = await passagesOf(split, corpus, 'preis', 'A')
  expect(all.passages.map((p) => [p.document, p.title, p.headings, p.text])).toEqual([
    ['test/alt.md', 'Beschluss alt', [], split.documents.get('test/alt.md')],
    ['test/neu.txt', 'Beschluss neu', [], split.documents.get('test/neu.txt')],
    ['test/urlaub.md', 'Urlaubsordnung', [], split.documents.get('test/urlaub.md')],
  ])
})

test.each(['A', 'B', 'B-ohne-stichworte'])(
  '%s lässt abgewählte Dokumente weg, danach sind sie wieder da',
  async (variant) => {
    const split = testSplit()
    const corpus = await corpusOf(split)
    const documents = async (id: string) =>
      new Set((await passagesOf(split, corpus, id, variant)).passages.map((p) => p.document))
    expect(await documents('preis-alt')).toEqual(new Set(['test/alt.md', 'test/urlaub.md']))
    expect(await documents('preis')).toEqual(
      new Set(['test/alt.md', 'test/neu.txt', 'test/urlaub.md']),
    )
  },
)

test('B liefert Ausschnitte mit Überschriften und exakten Positionen', async () => {
  const split = testSplit()
  const { passages, searchStatus } = await passagesOf(split, await corpusOf(split), 'preis', 'B')
  expect(searchStatus).toBe('ok')
  expect(passages.find((p) => p.document === 'test/alt.md')?.headings).toEqual(['Preise'])
  for (const p of passages) {
    expect(split.documents.get(p.document)?.slice(p.start, p.end)).toBe(p.text)
  }
})

test('nur B ergänzt Stichworttreffer, die der Vektorsuche fehlen', async () => {
  const split = testSplit()
  // Zwölf Füller liegen näher an der Frage als das gesuchte Wort.
  const family = split.families[0]
  for (let i = 0; i < 12; i++) {
    const path = `test/fuell-${i}.txt`
    split.documents.set(path, `Füller ${i}`)
    family?.documents.push({ path, title: `Füller ${i}`, date: null })
  }
  const embedder: Embedder = {
    model: 'fake',
    embed: async (texts, kind) =>
      texts.map((t) => Float32Array.from(kind === 'frage' || /Füller/.test(t) ? [1, 0] : [0, 1])),
  }
  const corpus = await corpusOf(split, embedder)
  const found = async (variant: string) =>
    (await passagesOf(split, corpus, 'preis', variant)).passages.map((p) => p.document)
  expect(await found('B')).toContain('test/alt.md')
  expect(await found('B-ohne-stichworte')).not.toContain('test/alt.md')
  expect(await found('B-ohne-stichworte')).toHaveLength(10)
})

test.each(['C', 'D'])(
  '%s scheitert ohne erschlossene Dokumente, statt wie B zu antworten',
  async (variant) => {
    const split = testSplit()
    const corpus = await corpusOf(split)
    await expect(passagesOf(split, corpus, 'preis', variant)).rejects.toThrow('nicht erschlossen')
  },
)

test('Importfehler und abweichender Text brechen ab und hinterlassen keinen Ordner', async () => {
  const folders = () => readdirSync(tmpdir()).filter((f) => f.startsWith('ancs-messung-')).length
  const broken = fakeEmbedder({
    before: () => {
      throw new Error('fetch failed', { cause: new Error('ECONNREFUSED') })
    },
  })
  const before = folders()
  await expect(prepareCorpus(testSplit(), broken)).rejects.toThrow(/Import gescheitert.*ECONNREF/)
  const split = testSplit()
  split.documents.set('test/neu.txt', '﻿Mit BOM')
  await expect(prepareCorpus(split, fakeEmbedder())).rejects.toThrow('weicht vom Original ab')
  expect(folders()).toBe(before)
})

test('prüft Zitate und speichert Stellen im Dokument', async () => {
  const split = testSplit()
  const { create } = fakeModel((_, { passages }) => {
    const passage = passages.findIndex((p) => p.text.includes(PRICE_OLD))
    const start = passages[passage]?.text.indexOf(PRICE_OLD) ?? -1
    const end = start + PRICE_OLD.length
    if (passage === -1) return ANSWER
    return [
      { type: 'text', text: '54 Euro.' },
      { type: 'citation', passage, start, end, quoted: PRICE_OLD },
      { type: 'citation', passage, start, end, quoted: 'erfunden' },
      { type: 'segment_end' },
      { type: 'stop', reason: 'fertig' },
    ]
  })
  const { rows } = await run(split, logPath(), create)
  const start = split.documents.get('test/alt.md')?.indexOf(PRICE_OLD) ?? -1
  for (const variant of ['A', 'B']) {
    const row = rows.find((r) => r.caseId === 'preis' && r.variant === variant)
    expect(row?.segments[0]?.citations).toEqual([
      { document: 'test/alt.md', start, end: start + 27, quoted: PRICE_OLD, valid: true },
      { document: null, start: null, end: null, quoted: 'erfunden', valid: false },
    ])
    expect(row).toMatchObject({ inputTokens: 100, outputTokens: 10, stop: 'fertig', error: null })
  }
})

test('ein Fehler wird mit Ursache gespeichert, der Lauf geht weiter, --weiter holt ihn nach', async () => {
  const split = testSplit()
  const path = logPath()
  const first = fakeModel((call) => {
    if (call === 1) throw new TypeError('fetch failed', { cause: new Error('ECONNRESET') })
    if (call === 2) return [{ type: 'text', text: 'halb' }]
    if (call === 3) return [{ type: 'stop', reason: 'fertig' }]
    return ANSWER
  })
  const before = await run(split, path, first.create)
  expect(before.rows).toHaveLength(6)
  expect(before.rows.map((r) => r.error)).toEqual([
    null,
    'fetch failed ← ECONNRESET',
    'Die Antwort ist vorzeitig abgebrochen.',
    'Das Modell hat keinen Text geliefert (fertig).',
    null,
    null,
  ])

  // Absturz mitten im Schreiben.
  appendFileSync(path, '{"type":"antw')
  const second = fakeModel(() => ANSWER)
  const after = await run(split, path, second.create, { resume: true })
  expect(second.calls()).toBe(3)
  expect(after.rows).toHaveLength(6)
  expect(after.rows.every((r) => r.error === null)).toBe(true)
})

test('fällt ein Suchweg aus, ist die Antwort gescheitert statt schlechter', async () => {
  const split = testSplit()
  let down = false
  const embedder = fakeEmbedder({
    before: () => {
      if (down) throw new Error('Ollama weg')
    },
  })
  const corpus = await corpusOf(split, embedder)
  down = true
  const { rows } = await run(split, logPath(), fakeModel(() => ANSWER).create, { corpus })
  expect(rows.filter((r) => r.variant === 'A').every((r) => r.error === null)).toBe(true)
  for (const row of rows.filter((r) => r.variant === 'B')) {
    expect(row.error).toMatch(/Suche teilweise: .*Ollama weg/)
  }
})

test('--weiter bricht bei anderem Modell, Prompt, TOP_K oder Dokument ab', () => {
  const split = testSplit()
  const path = logPath()
  const meta = testMeta(split, { variants: ['A'], runs: 1, caseIds: ['preis'] })
  openRun(path, meta, false)
  const before = readFileSync(path, 'utf8')
  for (const other of [{ model: 'x' }, { promptHash: 'x' }, { topK: 5 }, { inputHash: 'x' }]) {
    expect(() => openRun(path, { ...meta, ...other }, true)).toThrow('Fortsetzen nicht möglich')
  }
  expect(readFileSync(path, 'utf8')).toBe(before)
  expect(() => openRun(path, meta, false)).toThrow('EEXIST')
})

test('ein Abbruch von Hand schreibt keine Zeile', async () => {
  const stop = new AbortController()
  const { create } = fakeModel((call) => {
    if (call === 1) stop.abort()
    return ANSWER
  })
  const { rows } = await run(testSplit(), logPath(), create, { signal: stop.signal })
  expect(rows).toHaveLength(1)
})

test('--faelle verteilt gleichmäßig', () => {
  const items = Array.from({ length: 40 }, (_, i) => i)
  expect(spread(items, 4)).toEqual([0, 10, 20, 30])
  for (let n = 1; n <= 40; n++) expect(new Set(spread(items, n)).size).toBe(n)
  expect(spread(items, 99)).toEqual(items)
})

test('--faelle nimmt eine Anzahl oder Fall-IDs', () => {
  const ids = ['a', 'b', 'c', 'd']
  expect(pickCases(ids, '2')).toEqual(['a', 'c'])
  expect(pickCases(ids, 'd, b')).toEqual(['b', 'd'])
  expect(() => pickCases(ids, 'b,x')).toThrow('unbekannt ist x')
  expect(() => pickCases(ids, '0')).toThrow('ab 1')
})

test('die Zeile nennt den Hash der gesendeten Anfrage', async () => {
  const { rows } = await run(testSplit(), logPath(), (_, recordRequest) => ({
    name: 'test',
    async *answer(request) {
      recordRequest(JSON.stringify(request))
      yield* ANSWER
    },
  }))
  const hashes = rows.filter((r) => r.caseId === 'preis').map((r) => r.requestHash)
  expect(hashes[0]).toMatch(/^[0-9a-f]+$/)
  expect(new Set(hashes).size).toBe(2)
})
