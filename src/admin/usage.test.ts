import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { ollamaEmbedder } from '../embeddings/ollama.ts'
import { setup } from '../server/test-setup.ts'
import type { UsageRow } from '../store/admin.ts'
import { MIGRATIONS } from '../store/schema.ts'
import { costUsd } from './prices.ts'
import { usageRecorder, usageView } from './usage.ts'

const row = (inputTokens: number, more: Partial<UsageRow> = {}): UsageRow => ({
  purpose: 'import',
  provider: 'ollama',
  model: 'bge-m3',
  inputTokens,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  ...more,
})

/** Tokens je Tag, nur Tage mit Verbrauch. */
function used(view: ReturnType<typeof usageView>) {
  return Object.fromEntries(
    view.perDay.filter((d) => d.models.length).map((d) => [d.day, d.models[0]?.tokens]),
  )
}

it.each([
  // Umstellung auf Sommerzeit: Der 29. März hat 23 Stunden.
  {
    now: '2026-03-30T12:00:00Z',
    events: [
      ['2026-03-28T22:59:59.999Z', 1],
      ['2026-03-28T23:00:00Z', 10],
      ['2026-03-29T21:59:59.999Z', 100],
      ['2026-03-29T22:00:00Z', 1000],
    ],
    expected: { '2026-03-28': 1, '2026-03-29': 110, '2026-03-30': 1000 },
  },
  // Umstellung auf Winterzeit: Der 25. Oktober hat 25 Stunden.
  {
    now: '2026-10-26T12:00:00Z',
    events: [
      ['2026-10-24T21:59:59.999Z', 1],
      ['2026-10-24T22:00:00Z', 10],
      ['2026-10-25T22:59:59.999Z', 100],
      ['2026-10-25T23:00:00Z', 1000],
    ],
    expected: { '2026-10-24': 1, '2026-10-25': 110, '2026-10-26': 1000 },
  },
] as const)('teilt Tage nach Wiener Zeit, auch zur Umstellung: $now', (c) => {
  const { store } = setup()
  for (const [at, count] of c.events) store.admin.addUsage(Date.parse(at), row(count))
  const view = usageView(store.admin, 7, Date.parse(c.now))
  expect(used(view)).toEqual(c.expected)
  expect(view.total).toMatchObject({ calls: 4, inputTokens: 1111 })
})

it('ist lückenlos, endet heute in Wien und lässt Älteres weg', () => {
  const { store } = setup()
  // In Wien ist schon der 1. Jänner.
  const now = Date.parse('2026-12-31T23:30:00Z')
  for (const days of [7, 30, 90] as const) {
    const list = usageView(store.admin, days, now).perDay.map((d) => d.day)
    expect(list).toHaveLength(days)
    expect(list.at(-1)).toBe('2027-01-01')
    const steps = list.slice(1).map((d, i) => Date.parse(d) - Date.parse(list[i] as string))
    expect(new Set(steps)).toEqual(new Set([86_400_000]))
  }
  store.admin.addUsage(Date.parse('2026-12-25T22:59:59Z'), row(5))
  store.admin.addUsage(Date.parse('2026-12-25T23:00:00Z'), row(7))
  expect(usageView(store.admin, 7, now).total.inputTokens).toBe(7)
})

it('trennt Tokenarten und sortiert absteigend über alle Arten', () => {
  const { store } = setup()
  const now = Date.now()
  const claude = { provider: 'anthropic', model: 'x', purpose: 'antwort' } as const
  store.admin.addUsage(now, row(10))
  store.admin.addUsage(now, row(5, { purpose: 'suche' }))
  store.admin.addUsage(
    now,
    row(1, { ...claude, outputTokens: 2, cacheReadTokens: 30, cacheWriteTokens: 4 }),
  )
  const view = usageView(store.admin, 7, now)
  expect(view.total).toEqual({
    calls: 3,
    inputTokens: 16,
    outputTokens: 2,
    cacheReadTokens: 30,
    cacheWriteTokens: 4,
    costUsd: 0,
    incomplete: true,
  })
  expect(view.groups.map((g) => g.purpose)).toEqual(['antwort', 'import', 'suche'])
  expect(view.perDay.at(-1)?.models).toEqual([
    { provider: 'anthropic', model: 'x', tokens: 37 },
    { provider: 'ollama', model: 'bge-m3', tokens: 15 },
  ])
})

/** Ollama ohne Netz; `count` liefert prompt_eval_count. */
const ollama = (count: unknown) =>
  (async (_url: unknown, init?: RequestInit) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string[] }
    return Response.json({ embeddings: input.map(() => [1, 2]), prompt_eval_count: count })
  }) as typeof fetch

it('zeichnet je Batch die Zahl von Ollama auf und schätzt nie', async () => {
  const { store, logs, log } = setup()
  const recordUsage = usageRecorder(store.admin, log)
  const embedder = ollamaEmbedder({ fetch: ollama(9), batchSize: 2, recordUsage })
  await embedder.embed(['a', 'b', 'c'], 'passage')
  await embedder.embed(['a'], 'frage')
  for (const count of [undefined, null, '9', -1, 1.5]) {
    await ollamaEmbedder({ fetch: ollama(count), recordUsage }).embed(['a'], 'frage')
  }
  expect(usageView(store.admin, 7).groups).toMatchObject([
    { provider: 'ollama', model: 'bge-m3', purpose: 'import', calls: 2, inputTokens: 18 },
    { provider: 'ollama', model: 'bge-m3', purpose: 'suche', calls: 1, inputTokens: 9 },
  ])
  expect(logs).toEqual([])
})

it('ein Fehler beim Aufzeichnen stört weder Import noch Suche und steht im Log', async () => {
  const broken = setup()
  broken.store.close()
  const logs: string[] = []
  const recordUsage = usageRecorder(broken.store.admin, (message) => logs.push(message))
  const t = setup({ embedder: ollamaEmbedder({ fetch: ollama(9), recordUsage }) })
  const id = await t.importText('a.txt', 'Ein Text.')
  expect(t.versionView(id).import.status).toBe('durchsuchbar')
  expect(logs).toEqual(['Tokens nicht aufgezeichnet'])
})

it('die Datenbank lehnt negative Zahlen ab', () => {
  const t = setup()
  expect(() => t.store.admin.addUsage(0, row(-1))).toThrow(/CHECK/)
})

it('die Abfrage nach Zeit nutzt den Index', () => {
  const base = setup()
  const path = join(base.dir, 'index.db')
  setup({ dir: base.dir, dbPath: path })
  const raw = new DatabaseSync(path)
  const plan = raw.prepare('EXPLAIN QUERY PLAN SELECT * FROM usage_event WHERE at >= 1').all()
  raw.close()
  expect(JSON.stringify(plan)).toContain('usage_event_at')
})

it('trennt nach Anbieter: lokal kostenlos, bezahlt mit Preis, unbekannt nie als 0', () => {
  const { store } = setup()
  const now = Date.now()
  const paid = { provider: 'anthropic', model: 'claude-opus-5-5', purpose: 'antwort' } as const
  store.admin.addUsage(now, row(5_000_000))
  store.admin.addUsage(now, row(1_000_000, { provider: 'openai', model: 'text-embedding-3-small' }))
  store.admin.addUsage(
    now,
    row(1_000_000, {
      ...paid,
      outputTokens: 100_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 100_000,
    }),
  )
  const known = usageView(store.admin, 7, now)
  expect(known.providers).toMatchObject([
    { provider: 'anthropic', local: false, calls: 1, incomplete: false },
    { provider: 'openai', local: false, calls: 1, incomplete: false },
    { provider: 'ollama', local: true, calls: 1, costUsd: 0, incomplete: false },
  ])
  // 4 Eingabe + 2 Ausgabe + 0,20 Cache gelesen + 0,50 Cache geschrieben
  expect(known.providers[0]?.costUsd).toBeCloseTo(6.7)
  expect(known.providers[1]?.costUsd).toBeCloseTo(0.02)
  expect(known.total.costUsd).toBeCloseTo(6.72)

  store.admin.addUsage(now, row(1, { ...paid, model: 'claude-neu' }))
  const unknown = usageView(store.admin, 7, now)
  expect(unknown.groups.find((g) => g.model === 'claude-neu')?.costUsd).toBeNull()
  expect(unknown.total.incomplete).toBe(true)
  expect(unknown.providers.map((p) => p.incomplete)).toEqual([true, false, false])
})

it('bestimmt die Haiku-Stufe je Anfrage, nicht je Summe', () => {
  const { store } = setup()
  const now = Date.now()
  const haiku = {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    purpose: 'erschliessen',
  } as const
  for (let i = 0; i < 50; i++)
    store.admin.addUsage(now, row(5_000, { ...haiku, outputTokens: 1_000 }))
  // Genau 100.000 Prompt-Tokens zählt noch zur niedrigen Stufe.
  store.admin.addUsage(now, row(60_000, { ...haiku, cacheReadTokens: 40_000 }))
  store.admin.addUsage(now, row(150_000, { ...haiku, outputTokens: 2_000 }))
  const view = usageView(store.admin, 7, now)
  expect(view.groups).toHaveLength(1)
  expect(view.groups[0]).toMatchObject({ calls: 52, inputTokens: 460_000 })
  // niedrig: 50 * (0,0005 + 0,0005) + (0,006 + 0,0004); hoch: 0,075 + 0,005
  expect(view.groups[0]?.costUsd).toBeCloseTo(0.05 + 0.0064 + 0.08)
  expect(view.total.costUsd).toBeCloseTo(0.1364)
})

it('rechnet Sonnet und lisapc', () => {
  expect(
    costUsd('anthropic', 'claude-sonnet-5-5', {
      calls: 1,
      inputTokens: 1e6,
      outputTokens: 1e6,
      cacheReadTokens: 1e6,
      cacheWriteTokens: 1e6,
    }),
  ).toBeCloseTo(14.6)
  expect(
    costUsd('lisapc', 'qwen', {
      calls: 1,
      inputTokens: 5,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }),
  ).toBe(0)
})

it('nimmt die neuen Zwecke an und behält alte Zeilen bei der Migration', () => {
  const raw = new DatabaseSync(':memory:')
  const at = MIGRATIONS.findIndex((sql) => sql.includes('usage_event_neu'))
  for (const sql of MIGRATIONS.slice(0, at)) raw.exec(sql)
  raw.exec(`INSERT INTO usage_event (at, purpose, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
    VALUES (1, 'import', 'ollama', 'bge-m3', 7, 0, 0, 0)`)
  expect(() =>
    raw.exec(
      `INSERT INTO usage_event (at, purpose, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens) VALUES (2, 'abgleichen', 'x', 'y', 1, 0, 0, 0)`,
    ),
  ).toThrow()
  raw.exec(MIGRATIONS[at] ?? '')
  expect(raw.prepare('SELECT at, purpose, input_tokens FROM usage_event').all()).toEqual([
    { at: 1, purpose: 'import', input_tokens: 7 },
  ])
  expect(
    raw.prepare("SELECT name FROM sqlite_master WHERE name = 'usage_event_at'").all(),
  ).toHaveLength(1)
  raw.close()
  const { store } = setup()
  for (const purpose of ['erschliessen', 'abgleichen'] as const)
    store.admin.addUsage(5, row(3, { purpose }))
  expect(
    store.admin
      .usageBetween(0, 10)
      .map((r) => r.purpose)
      .sort(),
  ).toEqual(['abgleichen', 'erschliessen'])
})
