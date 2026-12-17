/** C und D: Gegenstellen und Hinweise aus bekannten Konflikten, mit falschem Modell. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import type { AnswerRequest } from '../../src/answer/model.ts'
import { read } from '../../src/claims/knowledge-fixture.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import {
  NO_TOKENS,
  type StructuredModel,
  StructuredModelError,
} from '../../src/model/structured.ts'
import { fakeStructuredModel } from '../../src/model/structured-fixture.ts'
import { prepareCorpus } from './corpus.ts'
import { testMeta, testSplit } from './fixture.ts'
import { allCases, appendLine, readAnswers } from './format.ts'
import { chain, intervention } from './kette.ts'
import { requestBody, requireReachable } from './lisapc.ts'
import { openRun, runVariants } from './runner.ts'

/** Die Suche findet `alt`, zehn Füller verdrängen das widersprechende `neu`. */
function conflictSplit() {
  const split = testSplit()
  split.documents.set('test/alt.md', 'Preis: 54 Euro\n')
  split.documents.set('test/neu.txt', 'Preis: 62 Euro\n')
  const quotes = new Map([
    ['alt', 'Preis: 54 Euro'],
    ['neu', 'Preis: 62 Euro'],
  ])
  for (const c of split.families[0]?.cases ?? []) {
    for (const e of c.evidence) e.quote = quotes.get(e.id) ?? e.quote
    if (c.id === 'preis') c.relations.push({ from: 'alt', to: 'neu', type: 'widerspricht' })
  }
  for (let i = 0; i < 12; i++) {
    const path = `test/fuell-${i}.txt`
    split.documents.set(path, `Füller ${i}\n`)
    split.families[0]?.documents.push({ path, title: `Füller ${i}`, date: null })
  }
  return split
}

const embedder: Embedder = {
  model: 'fake',
  embed: async (texts, kind) =>
    texts.map((t) =>
      Float32Array.from(
        kind === 'frage' || t.includes('54') ? [1, 0] : t.includes('Füller') ? [0.8, 0.6] : [0, 1],
      ),
    ),
}

function knowledge(model: StructuredModel = fakeStructuredModel(({ user }) => read(user))) {
  const parent = mkdtempSync(join(tmpdir(), 'wissen-test-'))
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }))
  const dir = join(parent, 'lauf.wissen')
  return { model, dir, signal: new AbortController().signal, log: () => {} }
}

async function answersOf(variants: string[], caseIds: string[]) {
  const split = conflictSplit()
  const stand = knowledge()
  const corpus = await prepareCorpus(split, embedder, stand)
  onTestFinished(() => corpus.close())
  const requests: AnswerRequest[] = []
  const path = `${stand.dir}.jsonl`
  const options = { variants, runs: 1, caseIds }
  await runVariants({
    split,
    corpus,
    options,
    done: openRun(path, testMeta(split, options), false),
    createModel: (_, recordRequest) => ({
      name: 'test',
      async *answer(request) {
        requests.push(request)
        recordRequest(await requestBody('test', request))
        yield { type: 'text', text: 'Antwort.' }
        yield { type: 'stop', reason: 'fertig' }
      },
    }),
    write: (row) => appendLine(path, row),
    signal: stand.signal,
  })
  const { rows } = readAnswers(path)
  const of = (variant: string) => {
    const i = rows.findIndex((r) => r.variant === variant)
    const [row, request] = [rows[i], requests[i]]
    if (!row || !request) throw new Error(`${variant} fehlt`)
    expect(row.error).toBeNull()
    return { row, request }
  }
  return { rows, of, split, dir: stand.dir }
}

test('C ergänzt die übersehene Gegenstelle, D dazu den Hinweis', async () => {
  const { of } = await answersOf(['B', 'C', 'D'], ['preis'])
  const [b, c, d] = [of('B'), of('C'), of('D')]
  expect(b.row.passages.map((p) => p.document)).not.toContain('test/neu.txt')
  expect(b.row).not.toHaveProperty('added')

  expect(c.row).toMatchObject({ added: 1 })
  expect(c.row.passages.slice(0, -1)).toEqual(b.row.passages)
  expect(c.row.passages.at(-1)?.document).toBe('test/neu.txt')
  expect(c.row).not.toHaveProperty('notes')
  expect(c.request).not.toHaveProperty('conflicts')

  expect(d.row).toMatchObject({ added: 1, passages: c.row.passages })
  expect(d.row.notes).toMatchObject([{ status: 'offen' }])
  expect(d.request.passages).toEqual(b.request.passages)
  expect(d.request.conflicts?.passages).toEqual(c.request.passages.slice(-1))
  expect(d.request.conflicts?.notes).toEqual(d.row.notes)
})

test('D schickt Zeichen für Zeichen dasselbe wie C, dazu nur den Hinweisblock', async () => {
  const { of } = await answersOf(['C', 'D'], ['preis'])
  const c = JSON.parse(await requestBody('test', of('C').request))
  const d = JSON.parse(await requestBody('test', of('D').request))
  const user = d.messages.at(-1)
  const block =
    /### Bekannte Widersprüche [0-9a-f]{12}\n[\s\S]*?### Ende Bekannte Widersprüche [0-9a-f]{12}\n\n/
  expect(user.content).toMatch(block)
  // Die Kennung der Begrenzer hängt auch am Hinweisblock, sie unterscheidet sich also.
  const withoutIds = (text: string) => text.replace(/^(### .*?) [0-9a-f]{12}\b/gm, '$1')
  user.content = withoutIds(user.content.replace(block, ''))
  const cUser = c.messages.at(-1)
  cUser.content = withoutIds(cUser.content)
  expect(d).toEqual(c)
})

test('ist eine Seite abgewählt, schicken C und D genau die Anfrage von B', async () => {
  const { of } = await answersOf(['B', 'C', 'D'], ['preis-alt'])
  expect(of('C').request).toEqual(of('B').request)
  expect(of('D').request).toEqual(of('B').request)
  expect(of('D').row).toMatchObject({ added: 0 })
})

test('die Reihenfolge der Varianten rotiert je Fall', async () => {
  const { rows } = await answersOf(
    ['B', 'C', 'D'],
    allCases(conflictSplit()).map((c) => c.id),
  )
  expect(rows.map((r) => r.variant).join('')).toBe('BCDCDBDBC')
})

test('der Wissensstand bleibt liegen, ein gescheitertes Dokument wird beim Fortsetzen nachgeholt', async () => {
  const split = conflictSplit()
  let down = true
  const reader = fakeStructuredModel(({ user }) => read(user))
  const stand = knowledge({
    name: reader.name,
    async generate(request, signal) {
      if (down && request.user.includes('62 Euro')) {
        throw new StructuredModelError('anfrage', 'weg', NO_TOKENS)
      }
      return reader.generate(request, signal)
    },
  })
  await expect(prepareCorpus(split, embedder, stand)).rejects.toThrow('nicht erschlossen')
  expect(existsSync(stand.dir)).toBe(true)

  down = false
  const second = await prepareCorpus(split, embedder, stand)
  // Ein Absturz im Fall lässt die Abwahl stehen.
  const version = second.store.claims.searchableVersions()[0]
  const stored = second.store.version(version ?? '')
  if (!stored) throw new Error('fehlt')
  second.store.setSelected(stored, false)
  second.close()

  const calls = reader.requests.length
  const third = await prepareCorpus(split, embedder, stand)
  onTestFinished(() => third.close())
  expect(reader.requests).toHaveLength(calls)
  expect(third.snapshot().texts.size).toBe(split.documents.size)
})

test('ein gescheitertes Dokument kommt am Ende desselben Laufs noch einmal dran', async () => {
  const split = conflictSplit()
  let failures = 1
  const reader = fakeStructuredModel(({ user }) => read(user))
  const lines: string[] = []
  const stand = knowledge({
    name: reader.name,
    async generate(request, signal) {
      if (request.user.includes('62 Euro') && failures-- > 0) {
        throw new StructuredModelError('form', 'falsche Form', NO_TOKENS)
      }
      return reader.generate(request, signal)
    },
  })
  const corpus = await prepareCorpus(split, embedder, { ...stand, log: (m) => lines.push(m) })
  onTestFinished(() => corpus.close())
  const { claims } = corpus.store
  const states = claims.searchableVersions().map((id) => claims.latestRun(id)?.status)
  expect(new Set(states)).toEqual(new Set(['fertig']))
  // Das Dokument steht mit Titel da, nicht mit der ID des Laufs.
  expect(lines.filter((l) => /gescheitert: falsche Form/.test(l))).toEqual([
    expect.stringMatching(/^Wissen: „.+“ gescheitert: falsche Form$/),
  ])
  expect(lines.filter((l) => l.includes('neuer Versuch'))).toHaveLength(1)
})

test('ein nicht erreichbarer Server fällt vor dem Lauf auf', async () => {
  const access = { baseUrl: 'https://weg/v1', apiKey: 'k', model: 'm' }
  const { signal } = new AbortController()
  const answer = (status: number) => async () => new Response('', { status })
  await expect(requireReachable(access, signal, answer(200))).resolves.toBeUndefined()
  await expect(requireReachable(access, signal, answer(401))).rejects.toThrow('LISAPC_URL prüfen')
  const down = async () => Promise.reject(new TypeError('fetch failed'))
  await expect(requireReachable(access, signal, down)).rejects.toThrow('nicht erreichbar')
})

test('ein Abbruch beim Erschließen beendet die Vorbereitung', async () => {
  const stop = new AbortController()
  const reader = fakeStructuredModel(({ user }) => read(user))
  const stand = knowledge({
    name: reader.name,
    async generate(request, signal) {
      stop.abort()
      return reader.generate(request, signal)
    },
  })
  await expect(
    prepareCorpus(conflictSplit(), embedder, { ...stand, signal: stop.signal }),
  ).rejects.toThrow(/abort/i)
  expect(reader.requests.length).toBeLessThan(3)
})

test('die Kette zeigt Aussagen, Relation, Konflikt und wo C und D eingreifen', async () => {
  const { rows, split, dir } = await answersOf(['B', 'C', 'D'], ['preis', 'preis-alt'])
  expect(intervention(rows)).toEqual({
    cFromB: { cases: ['preis'], of: 2 },
    dFromB: { cases: ['preis'], of: 2 },
    dFromC: { cases: ['preis'], of: 2 },
  })
  const report = chain(split, dir, rows)
  expect(report).toContain('C in 1 von 2: preis')
  expect(report).toMatch(/- \S+ widerspricht \S+: widerspricht/)
  expect(report).toContain('- **offen**')
  expect(report).toContain('ergänzt: test/neu.txt')
  expect(report).toContain('Hinweis offen')
  expect(report).not.toContain('keine Aussage')
})
