import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test } from 'vitest'
import type { Split } from '../../evals/load.ts'
import { labelsIn } from '../../src/claims/relate-fixture.ts'
import { FAKE_USAGE, fakeStructuredModel } from '../../src/model/structured-fixture.ts'
import { MIGRATIONS } from '../../src/store/schema.ts'
import { PRICE_NEW, PRICE_OLD, testSplit } from '../variants/fixture.ts'
import { type CheckCase, labelledPairs, run3Pairs } from './check-pairs.ts'
import {
  type CheckRow,
  renderSummary,
  requestChars,
  requestOf,
  runChecks,
  summarize,
} from './check-runner.ts'
import { inputDocuments } from './format.ts'
import type { RelateInput } from './relate-format.ts'

const never = new AbortController().signal
const REPLACED = 'Das ersetzt den alten Beschluss.'

/** Der Testfallsatz mit einer Relation zwischen altem und neuem Preis. */
function priceSplit(type: 'widerspricht' | 'löst-ab', deselected: string[] = []): Split {
  const split = testSplit()
  for (const c of split.families.flatMap((f) => f.cases)) {
    c.relations = c.id === 'preis' ? [{ from: 'neu', to: 'alt', type }] : []
    if (c.id === 'preis') c.deselected = deselected
  }
  return split
}

/** Je Preis eine Aussage und je weiterem Merkmal eine mit demselben Zitat. */
function inputWith(split: Split, attributes: string[]): RelateInput {
  const documents = inputDocuments(split)
  const claims = documents.flatMap(({ path, text, passages }) =>
    [PRICE_OLD, PRICE_NEW]
      .filter((quote) => text.includes(quote))
      .flatMap((quote) =>
        attributes.map((attribute) => {
          const start = text.indexOf(quote)
          return {
            id: `${path}#${attribute}`,
            documentTextId: path,
            passageStart: passages.find((p) => p.start <= start && start < p.end)?.start ?? 0,
            start,
            end: start + quote.length,
            subject: 'Monitor',
            attribute,
            value: quote,
            unit: null,
            basis: null,
            negated: false,
            modality: 'gilt' as const,
            scope: null,
            period: null,
            supported: 'ungeprüft' as const,
          }
        }),
      ),
  )
  return { documents: new Map(documents.map((d) => [d.path, d])), claims }
}

test('findet beide Seiten eines Paars, bei einer Ablösung gilt die erste', () => {
  const split = priceSplit('löst-ab', ['test/urlaub.md'])
  const { pairs, unmatched } = labelledPairs(split, inputWith(split, ['Preis']))
  expect(unmatched).toEqual([])
  expect(pairs).toMatchObject([
    {
      id: 'preis',
      expected: { kind: 'löst ab', winner: 'test/neu.txt#Preis' },
      claims: [{ id: 'test/neu.txt#Preis' }, { id: 'test/alt.md#Preis' }],
    },
  ])
  expect([...(pairs[0]?.documents.keys() ?? [])]).toEqual(['test/alt.md', 'test/neu.txt'])
})

test('nennt jedes nicht zugeordnete Paar mit Grund', () => {
  const split = priceSplit('widerspricht')
  expect(labelledPairs(split, inputWith(split, []))).toEqual({
    pairs: [],
    unmatched: [
      {
        id: 'preis',
        reason:
          'neu: keine erschlossene Aussage an dieser Stelle; alt: keine erschlossene Aussage an dieser Stelle',
      },
    ],
  })
  const ambiguous = inputWith(split, ['Preis', 'Währung'])
  const { unmatched } = labelledPairs(split, ambiguous, { 'preis/neu': 'Preis' })
  expect(unmatched).toEqual([
    {
      id: 'preis',
      reason: 'alt: mehrere Aussagen an dieser Stelle, keine davon ausgewählt: „Preis“, „Währung“',
    },
  ])
  const chosen = { 'preis/neu': 'Preis', 'preis/alt': 'Preis' }
  expect(labelledPairs(split, ambiguous, chosen).pairs).toHaveLength(1)
})

/** Datenbank wie nach einem Lauf: je Dokument eine Quelle, ein Lauf und eine Aussage. */
function database(uploads: Record<string, string>, relations: [string, string, string, string][]) {
  const dir = mkdtempSync(join(tmpdir(), 'gegenpruefung-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'everlast.db')
  const db = new DatabaseSync(path)
  for (const sql of MIGRATIONS) db.exec(sql)
  db.exec("INSERT INTO notebook (id, name) VALUES ('n', 'Test')")
  const text = 'Die Lampe hat 40 Watt.'
  for (const [id, at] of Object.entries(uploads)) {
    db.exec(`
      INSERT INTO source (id, notebook_id, title) VALUES ('${id}', 'n', 'Blatt ${id}');
      INSERT INTO source_version (id, source_id, hash, file_name, kind, created_at)
        VALUES ('${id}', '${id}', '${id}', '${id}.md', 'md', '${at}');
      INSERT INTO document_text (id, version_id, parser, text, boxes, pages, pages_without_text)
        VALUES ('${id}', '${id}', 'p', '${text}', '[]', '[]', '[]');
      INSERT INTO passage (id, document_text_id, start, "end", headings, hash)
        VALUES ('${id}', '${id}', 0, ${text.length}, '[]', 'h');
      INSERT INTO knowledge_run (id, document_text_id, model, prompt)
        VALUES ('${id}', '${id}', 'm', 'p');
      INSERT INTO knowledge_passage (run_id, start, "end", hash, rejected)
        VALUES ('${id}', 0, ${text.length}, 'h', 0);
      INSERT INTO claim (id, run_id, passage_start, subject, attribute, value, negated, modality,
                         start, "end", supported)
        VALUES ('${id}1', '${id}', 0, 'Lampe', 'Leistung', '40', 0, 'gilt', 0, 9, 'ja');`)
  }
  for (const [id, run, kind, sides] of relations) {
    const [a, b] = sides.split(' ')
    db.prepare(
      'INSERT INTO relation (id, run_id, a_id, b_id, kind, extent) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, run, a ?? '', b ?? '', kind, kind === 'löst ab' ? 'ganz' : null)
  }
  db.close()
  return path
}

test('stellt die Eingabe von Lauf 3 nach und nennt fehlende und unbekannte Relationen', () => {
  const path = database(
    {
      a: '2026-01-01T10:00:00.000Z',
      b: '2026-01-01T10:00:00.010Z',
      c: '2026-01-01T11:00:00.000Z',
      d: '2026-01-01T12:00:00.000Z',
    },
    [
      ['r1', 'a', 'widerspricht', 'a1 b1'],
      ['r2', 'c', 'löst ab', 'b1 a1'],
      ['r3', 'd', 'unklar', 'a1 d1'],
      ['r4', 'd', 'ohne Bezug', 'b1 d1'],
    ],
  )
  const { pairs, unmatched } = run3Pairs(path, {
    r1: { kind: 'widerspricht', note: 'offen' },
    r2: { kind: 'löst ab', note: 'geklärt' },
    r9: { kind: 'unklar', note: 'weg' },
  })
  expect(unmatched).toEqual([
    { id: 'r3', reason: 'unklar, aber ohne Erwartung' },
    { id: 'r9', reason: 'Relation fehlt: weg' },
  ])
  const [first, second] = pairs
  // Zusammen hochgeladen, die Klarstellung gab es noch nicht.
  expect([...(first?.documents.keys() ?? [])]).toEqual(['a', 'b'])
  expect(first?.claims.map((c) => c.supported)).toEqual(['ungeprüft', 'ungeprüft'])
  // Erneut geprüft wegen `c`: nur Stellen von dort.
  expect([...(second?.documents.keys() ?? [])]).toEqual(['a', 'b', 'c'])
  expect(second?.refs).toEqual([{ documentTextId: 'c', passageStart: 0 }])
  expect(second?.expected).toEqual({ kind: 'löst ab', winner: 'b1' })
})

const reply = (fields: object) => ({
  supported1: true,
  supported2: true,
  sameAttribute: true,
  evidence: [],
  verdict: 'widerspricht',
  current: null,
  extent: 'ganz',
  question: null,
  ...fields,
})

function pricePair(): CheckCase {
  const split = priceSplit('löst-ab')
  split.documents.set('test/neu.txt', `${PRICE_NEW}\n\n${REPLACED}\n`)
  const [pair] = labelledPairs(split, inputWith(split, ['Preis'])).pairs
  if (!pair) throw new Error('Paar fehlt')
  return pair
}

async function rowsOf(pairs: CheckCase[], answer: (user: string) => unknown) {
  const rows: CheckRow[] = []
  const model = fakeStructuredModel(({ user }) => answer(user))
  await runChecks({ pairs, model, write: (row) => rows.push(row), signal: never })
  return { rows, model }
}

test('der Trockenlauf kennt genau die Anfrage des echten Laufs', async () => {
  const pair = pricePair()
  const request = await requestOf(pair)
  const { model } = await rowsOf([pair], () => reply({}))
  expect(model.requests).toHaveLength(1)
  expect(request.system).toBe(model.requests[0]?.system)
  expect(request.user).toBe(model.requests[0]?.user)
  expect(requestChars(request)).toBeGreaterThan(request.system.length + request.user.length)
})

test('speichert Ergebnis, Stand vor den Regeln, Seite, Verbrauch und Fehler', async () => {
  const pair = pricePair()
  const replaced = (winner: string) => (user: string) =>
    reply({
      verdict: 'löst ab',
      current: labelsIn(user).find((label) => label.includes(winner)),
      evidence: [{ place: 1, quote: REPLACED }],
    })
  const [right] = (await rowsOf([pair], replaced('62'))).rows
  expect(right).toMatchObject({
    pairId: 'preis',
    origin: 'gelabelt',
    expected: 'löst ab',
    result: 'löst ab',
    rightWinner: true,
    usage: FAKE_USAGE,
    error: null,
  })
  expect((await rowsOf([pair], replaced('54'))).rows[0]?.rightWinner).toBe(false)

  const renamed: CheckCase = {
    ...pair,
    claims: [{ ...pair.claims[0], attribute: 'Farbe' }, pair.claims[1]],
  }
  const [hidden] = (await rowsOf([renamed], () => reply({ sameAttribute: false }))).rows
  expect(hidden).toMatchObject({
    result: 'ohne Bezug',
    beforeRules: 'widerspricht',
    sameAttribute: false,
  })
  const [unsupported] = (await rowsOf([pair], () => reply({ supported1: false }))).rows
  expect(unsupported).toMatchObject({ result: 'ohne Bezug', beforeRules: 'ohne Bezug' })

  const [failed] = (
    await rowsOf([pair], () => {
      throw new Error('Ausfall')
    })
  ).rows
  expect(failed).toMatchObject({ result: null, beforeRules: null, error: 'Ausfall' })
})

test('die Zusammenfassung trennt echte Konflikte, Scheinkonflikte und Strittiges', () => {
  const row = (
    pairId: string,
    expected: CheckRow['expected'],
    beforeRules: CheckRow['beforeRules'],
    result = beforeRules,
    more: Partial<CheckRow> = {},
  ): CheckRow => ({
    type: 'gegenpruefung',
    model: 'attrappe',
    pairId,
    origin: 'gelabelt',
    expected,
    result,
    beforeRules,
    rightWinner: null,
    rightWinnerBeforeRules: null,
    sameAttribute: true,
    supported: ['ja', 'ja'],
    question: null,
    error: null,
    usage: FAKE_USAGE,
    ms: 1,
    ...more,
  })
  const [summary] = summarize([
    row('genau', 'widerspricht', 'widerspricht'),
    row('andere Art', 'löst ab', 'widerspricht'),
    row('falsche Seite', 'löst ab', 'löst ab', 'löst ab', { rightWinner: false }),
    row('verdeckt', 'unklar', 'unklar', 'ohne Bezug'),
    row('gescheitert', 'widerspricht', null, null, { error: 'Ausfall' }),
    row('Regel hilft', 'ohne Bezug', 'widerspricht', 'ohne Bezug'),
    row('Modell hilft', 'vereinbar', 'vereinbar'),
    row('bleibt falsch', 'vereinbar', 'widerspricht'),
    row('egal', 'strittig', 'widerspricht'),
  ])
  if (!summary) throw new Error('Zusammenfassung fehlt')
  expect(summary).toMatchObject({
    real: { total: 5, kept: 3, exact: 1, hiddenByRules: ['verdeckt'] },
    false: { total: 3, removed: 2, byRules: 1 },
    failed: ['gescheitert'],
    usage: { calls: 9, inputTokens: 90, outputTokens: 45 },
  })
  expect(renderSummary(summary)).toContain('Echte Konflikte behalten: 3 von 5')
})
