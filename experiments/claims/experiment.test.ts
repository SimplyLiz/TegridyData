import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { familySchema } from '../../evals/schema.ts'
import type { StructuredModel } from '../../src/model/structured.ts'
import { fakeStructuredModel } from '../../src/model/structured-fixture.ts'
import { PRICE_NEW, PRICE_OLD, testSplit } from '../variants/fixture.ts'
import { appendLine } from '../variants/format.ts'
import { evaluate, renderReport } from './evaluate.ts'
import { inputDocuments, inputHash, type Meta, readLog } from './format.ts'
import { openRun, runExtraction } from './runner.ts'

const base = testSplit()
const split = {
  ...base,
  families: base.families.map((family) =>
    familySchema.parse({
      ...family,
      cases: family.cases.map((c) =>
        c.id === 'preis'
          ? { ...c, relations: [{ from: 'alt', to: 'neu', type: 'widerspricht' }] }
          : c,
      ),
    }),
  ),
}
const documents = inputDocuments(split)
const meta: Meta = {
  type: 'meta',
  model: 'attrappe',
  extractVersion: 'v1',
  inputHash: inputHash(documents),
  gitSha: 'abc',
  startedAt: '2026-01-01T00:00:00Z',
}

/** Zitiert jeden der Texte, der in der Anfrage steht. */
function quoting(...quotes: string[]) {
  return fakeStructuredModel(({ user }) => {
    if (user.includes('### Dokument ')) return { conditions: [] }
    return {
      claims: quotes
        .filter((quote) => user.includes(quote))
        .map((quote) => ({
          quote,
          subject: 'Monitor',
          attribute: 'Preis',
          value: 'Wert',
          unit: null,
          basis: null,
          negated: false,
          modality: 'gilt',
          scope: null,
          period: null,
        })),
    }
  })
}

function logPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aussagen-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'lauf.jsonl')
}

async function run(
  path: string,
  model: StructuredModel,
  { resume = false, signal = new AbortController().signal } = {},
) {
  const done = openRun(path, meta, resume)
  await runExtraction({ documents, model, done, signal, write: (row) => appendLine(path, row) })
  return readLog(path)
}

test('sichert Aussagen und wertet die Deckung aus', async () => {
  // Einmal ein kurzes Zitat im Beleg, einmal der ganze Beleg.
  const log = await run(logPath(), quoting('54 Euro', PRICE_NEW))
  const result = evaluate(split, documents, log)
  // `alt` steht in zwei Fällen und zählt einmal.
  expect(result.spots.map((s) => [s.names, s.coverage, s.inRelation])).toEqual([
    [['preis/alt', 'preis-alt/alt'], 'abgedeckt', true],
    [['preis/neu'], 'abgedeckt', true],
  ])
  expect(result.pairs).toEqual({ total: 1, covered: 1 })
})

test('nennt nicht gefundene Stellen', async () => {
  const log = await run(logPath(), quoting(PRICE_OLD))
  const result = evaluate(split, documents, log)
  expect(result.pairs).toEqual({ total: 1, covered: 0 })
  const report = renderReport(documents, log, result)
  expect(report).toContain('| alle aus `evidence` | 2 | 1 | 0 | 1 |')
  expect(report).toContain(`fehlt, in Relation (preis/neu): ${JSON.stringify(PRICE_NEW)}`)
})

test('ein angeschnittener Rand ist nur berührt', async () => {
  // Überschrift und erste zwei Zeichen des Belegs.
  const log = await run(logPath(), quoting('# Preise\n\nDe'))
  const [old] = evaluate(split, documents, log).spots
  expect(old?.coverage).toBe('berührt')
})

test('setzt fort: wiederholt nur Gescheitertes und Fehlendes', async () => {
  const path = logPath()
  const good = quoting(PRICE_OLD, PRICE_NEW)
  let calls = 0
  const flaky: StructuredModel = {
    name: 'attrappe',
    async generate(request, signal) {
      // Zweiter Aufruf: erste Passage. Dritter: Bedingungen des zweiten Dokuments.
      if (++calls === 2 || calls === 3) throw new Error('Ausfall')
      return good.generate(request, signal)
    },
  }
  const first = await run(path, flaky)
  expect([...first.rows.values()].filter((r) => r.error !== null)).toHaveLength(2)
  expect(evaluate(split, documents, first).spots.every((s) => !s.processed)).toBe(true)

  appendFileSync(path, '{"type":"pass')
  const before = good.requests.length
  const second = await run(path, good, { resume: true })
  // Eine Passage im ersten, Bedingungen und Passage im zweiten Dokument.
  expect(good.requests.length - before).toBe(3)
  expect([...second.rows.values()].every((r) => r.error === null)).toBe(true)
  expect(second.attempts).toHaveLength(first.attempts.length + 3)
  expect(evaluate(split, documents, second).pairs.covered).toBe(1)
})

test('setzt nicht mit anderen Prompts fort', async () => {
  const path = logPath()
  await run(path, quoting())
  expect(() => openRun(path, { ...meta, extractVersion: 'v2' }, true)).toThrow('Prompts')
})

test('ein Abbruch hinterlässt keine Zeile', async () => {
  const stop = new AbortController()
  const model = fakeStructuredModel(() => {
    stop.abort()
    return { conditions: [] }
  })
  const log = await run(logPath(), model, { signal: stop.signal })
  expect(log.attempts).toEqual([])
})
