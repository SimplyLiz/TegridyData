/** Beide Varianten auf denselben Paaren, jede Antwort sofort gespeichert. Auswertung nach dem Plan. */
import { readFileSync, writeFileSync } from 'node:fs'
import * as z from 'zod'
import type { RelateDocuments } from '../../src/claims/candidates.ts'
import {
  addTokens,
  jsonSchemaOf,
  NO_TOKENS,
  type StructuredModel,
  StructuredModelError,
} from '../../src/model/structured.ts'
import { appendLine, cutUnfinishedLine, describeError, hashOf } from '../variants/format.ts'
import { bundleCall, type ClassifyCall, singleCall } from './bundle.ts'
import { bundlesOf, type ClassifyTask } from './bundle-data.ts'

export const VARIANTS = ['einzeln', 'buendel'] as const
export type Variant = (typeof VARIANTS)[number]
export const DATASETS = ['lauf3', 'gelabelt'] as const
export type DatasetName = (typeof DATASETS)[number]

export interface Dataset {
  name: DatasetName
  documents: RelateDocuments
  tasks: readonly ClassifyTask[]
}

/** Ein Paar mit bekanntem Urteil. Nur `isReal` prüft auf übersehene Konflikte. */
export interface KnownPair {
  id: string
  dataset: DatasetName
  pair: string
  expected: string
  isReal: boolean
}

const meta = z.object({
  type: z.literal('meta'),
  model: z.string(),
  size: z.number(),
  rounds: z.number(),
  datasets: z.array(z.enum(DATASETS)),
  /** Alle Anfragen im Wortlaut: Prompt, Eingabe und Schema. */
  inputHash: z.string(),
  known: z.array(
    z.object({
      id: z.string(),
      dataset: z.enum(DATASETS),
      pair: z.string(),
      expected: z.string(),
      isReal: z.boolean(),
    }),
  ),
  /** Gelabelte Paare, die die Auswahl nicht anbietet oder die keiner Aussage zugeordnet sind. */
  missing: z.array(z.string()),
  gitSha: z.string(),
  startedAt: z.string(),
})
export type BundleMeta = z.infer<typeof meta>

const resumed = z.object({
  type: z.literal('fortsetzung'),
  gitSha: z.string(),
  startedAt: z.string(),
})

const row = z.object({
  type: z.literal('einordnung'),
  dataset: z.enum(DATASETS),
  variant: z.enum(VARIANTS),
  round: z.number(),
  /** Nummer des Aufrufs in seinem Datensatz und seiner Variante. */
  call: z.number(),
  pairs: z.number(),
  results: z.array(z.object({ pair: z.string(), kind: z.string(), checked: z.boolean() })),
  /** `anfrage`: Die Verbindung scheiterte, nicht das Modell. `--weiter` wiederholt nur das. */
  failure: z.string().nullable(),
  error: z.string().nullable(),
  usage: z.object({
    calls: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheReadTokens: z.number(),
    cacheWriteTokens: z.number(),
  }),
  ms: z.number(),
  /** Laut Server, über alle Versuche. null: Er nennt keine Zeiten. */
  readMs: z.number().nullable(),
  writeMs: z.number().nullable(),
})
export type BundleRow = z.infer<typeof row>

const line = z.union([meta, resumed, row])
const keyOf = (r: Pick<BundleRow, 'dataset' | 'variant' | 'round' | 'call'>) =>
  `${r.dataset}/${r.variant}/${r.round}/${r.call}`

export function callsOf({ documents, tasks }: Dataset, variant: Variant, size: number) {
  return variant === 'einzeln'
    ? tasks.map((task) => singleCall(documents, task))
    : bundlesOf(tasks, size).map((bundle) => bundleCall(documents, bundle))
}

export const inputHashOf = (datasets: readonly Dataset[], size: number): string =>
  hashOf(
    datasets.flatMap((dataset) =>
      VARIANTS.flatMap((variant) =>
        callsOf(dataset, variant, size).map(({ request }) => [
          request.system,
          // Die Trennzeile der Blöcke hängt am Inhalt, sonst ist nichts zufällig.
          request.user,
          jsonSchemaOf(request.schema),
        ]),
      ),
    ),
  )

/** Eine letzte Zeile ohne Zeilenende zählt nicht. Je Aufruf gilt die neueste Zeile. */
export function readBundleLog(path: string): { meta: BundleMeta; rows: BundleRow[] } {
  const [first, ...rest] = readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((text, i) => {
      try {
        return line.parse(JSON.parse(text))
      } catch (cause) {
        throw new Error(`${path}, Zeile ${i + 1}: ungültig`, { cause })
      }
    })
  if (first?.type !== 'meta') throw new Error(`${path}: erste Zeile ohne Metadaten`)
  const rows = new Map<string, BundleRow>()
  for (const r of rest) if (r.type === 'einordnung') rows.set(keyOf(r), r)
  return { meta: first, rows: [...rows.values()] }
}

/** Legt die Datei an oder prüft, dass sie zum selben Versuch gehört. Gibt die fertigen Zeilen zurück. */
export function openBundleRun(path: string, next: BundleMeta, resume: boolean): BundleRow[] {
  if (!resume) {
    writeFileSync(path, `${JSON.stringify(next)}\n`, { flag: 'wx' })
    return []
  }
  const log = readBundleLog(path)
  for (const key of ['model', 'size', 'rounds', 'inputHash'] as const) {
    if (log.meta[key] !== next[key]) {
      throw new Error(`Fortsetzen nicht möglich, ${key} anders: ${log.meta[key]} → ${next[key]}`)
    }
  }
  cutUnfinishedLine(path)
  appendLine(path, { type: 'fortsetzung', gitSha: next.gitSha, startedAt: next.startedAt })
  // Was das Modell selbst verdirbt, ist ein Ergebnis. Wiederholt sähe es besser aus, als es ist.
  return log.rows.filter((r) => r.failure !== 'anfrage')
}

export interface ServerTimes {
  readMs: number
  writeMs: number
}

/** Liest die Zeiten aus der Antwort von llama.cpp mit. */
export function timedFetch(doFetch: typeof fetch = fetch) {
  let times: ServerTimes | null = null
  const wrapped: typeof fetch = async (...args) => {
    const response = await doFetch(...args)
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as { timings?: { prompt_ms?: unknown; predicted_ms?: unknown } } | null
    const { prompt_ms: read, predicted_ms: write } = body?.timings ?? {}
    if (typeof read === 'number' && typeof write === 'number') {
      times = { readMs: (times?.readMs ?? 0) + read, writeMs: (times?.writeMs ?? 0) + write }
    }
    return response
  }
  const take = () => {
    const taken = times
    times = null
    return taken
  }
  return { fetch: wrapped, take }
}

const CALL_MS = 600_000
/** So viele Verbindungsfehler nacheinander heißen: Der Server ist weg. */
const MAX_LOST = 3

/** Nacheinander und je Runde abwechselnd, weil LisaPC einen Slot hat und Ergebnisse schwanken. */
export async function runBundles(deps: {
  datasets: readonly Dataset[]
  size: number
  rounds: number
  model: StructuredModel
  takeTimes?: () => ServerTimes | null
  done: readonly BundleRow[]
  write: (row: BundleRow) => void
  signal: AbortSignal
}): Promise<void> {
  const { datasets, size, rounds, model, takeTimes = () => null, write, signal } = deps
  const done = new Set(deps.done.map(keyOf))
  let lost = 0
  for (let round = 1; round <= rounds; round++) {
    for (const dataset of datasets) {
      for (const variant of VARIANTS) {
        for (const [i, call] of callsOf(dataset, variant, size).entries()) {
          const at = { dataset: dataset.name, variant, round, call: i + 1 }
          if (done.has(keyOf(at))) continue
          takeTimes()
          const result = await classify(model, call, signal)
          // Von Hand abgebrochen ist kein Ergebnis, `--weiter` holt es nach.
          if (signal.aborted) return
          const times = takeTimes()
          write({
            type: 'einordnung',
            ...at,
            pairs: call.pairs,
            ...result,
            readMs: times && Math.round(times.readMs),
            writeMs: times && Math.round(times.writeMs),
          })
          lost = result.failure === 'anfrage' ? lost + 1 : 0
          if (lost === MAX_LOST) throw new Error(`Server nicht erreichbar: ${result.error}`)
        }
      }
    }
  }
}

async function classify(model: StructuredModel, call: ClassifyCall, signal: AbortSignal) {
  const started = performance.now()
  const ms = () => Math.round(performance.now() - started)
  const limited = AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)])
  try {
    const { value, usage } = await model.generate(call.request, limited)
    return { results: call.read(value), failure: null, error: null, usage, ms: ms() }
  } catch (error) {
    if (!(error instanceof StructuredModelError)) throw error
    const { failure, usage } = error
    return { results: [], failure, error: describeError(error), usage, ms: ms() }
  }
}

/** Je Runde: weiter zur Gegenprüfung, übersehen, gescheitert oder noch nicht gelaufen. */
export type Outcome = 'gefunden' | 'übersehen' | 'gescheitert' | 'fehlt'

export interface Judgement {
  /** Alle Aufrufe aller Runden liegen vor. Vorher gilt kein Urteil. */
  complete: boolean
  known: (KnownPair & {
    outcomes: Record<Variant, Outcome[]>
    kinds: Record<Variant, (string | null)[]>
  })[]
  /** Regel 1: heute immer gefunden, gebündelt mindestens einmal übersehen. */
  missed: string[]
  /** Regel 2: heute selbst nicht immer gefunden. */
  unstable: string[]
  /** Regel 3. */
  failed: Record<Variant, number>
  /** Regel 4: Anteil der Paare mit anderem Urteil, gemittelt über alle Paare von Runden. */
  disagreement: Record<DatasetName, Record<'heute' | 'buendel' | 'zwischen', Disagreement | null>>
  cost: Record<Variant, Cost>
}

/** `kind`: andere Einordnung. `checked`: anders entschieden, ob die Gegenprüfung folgt. */
export interface Disagreement {
  kind: number
  checked: number
}

interface Cost {
  requests: number
  corrections: number
  inputTokens: number
  outputTokens: number
  ms: number
  readMs: number | null
  writeMs: number | null
}

export function judge({ meta, rows }: { meta: BundleMeta; rows: readonly BundleRow[] }): Judgement {
  const rounds = Array.from({ length: meta.rounds }, (_, i) => i + 1)
  const of = (variant: Variant) => rows.filter((r) => r.variant === variant)
  type Entry = BundleRow['results'][number]
  const tables = new Map<string, Map<string, Entry>>()
  for (const r of rows) {
    const key = `${r.dataset}/${r.variant}/${r.round}`
    const table = tables.get(key) ?? new Map<string, Entry>()
    tables.set(key, table)
    for (const entry of r.results) table.set(entry.pair, entry)
  }
  const tableOf = (dataset: DatasetName, variant: Variant, round: number) =>
    tables.get(`${dataset}/${variant}/${round}`)

  // Beide Varianten haben dieselben Paare, also ist jede vollständige Runde gleich groß.
  const pairsIn = (dataset: DatasetName, variant: Variant, round: number) =>
    rows
      .filter((r) => r.dataset === dataset && r.variant === variant && r.round === round)
      .reduce((sum, r) => sum + r.pairs, 0)
  const isAnswered = rows.every((r) => r.failure !== 'anfrage')
  const isFull = (dataset: DatasetName) => {
    const counts = VARIANTS.flatMap((v) => rounds.map((round) => pairsIn(dataset, v, round)))
    return (counts[0] ?? 0) > 0 && new Set(counts).size === 1
  }
  const complete = isAnswered && meta.datasets.every(isFull)

  const known = meta.known.map((pair) => {
    const entries = (variant: Variant) =>
      rounds.map((round) => tableOf(pair.dataset, variant, round)?.get(pair.pair))
    const outcomes = (variant: Variant): Outcome[] =>
      entries(variant).map((entry) => {
        if (entry) return entry.checked ? 'gefunden' : 'übersehen'
        return complete ? 'gescheitert' : 'fehlt'
      })
    const kinds = (variant: Variant) => entries(variant).map((entry) => entry?.kind ?? null)
    return {
      ...pair,
      outcomes: { einzeln: outcomes('einzeln'), buendel: outcomes('buendel') },
      kinds: { einzeln: kinds('einzeln'), buendel: kinds('buendel') },
    }
  })
  const real = known.filter((k) => k.isReal)
  const isStable = (k: (typeof known)[number]) => k.outcomes.einzeln.every((o) => o === 'gefunden')

  const compare = (
    dataset: DatasetName,
    left: Variant,
    right: Variant,
    isWanted: (i: number, j: number) => boolean,
  ): Disagreement | null => {
    const values = rounds.flatMap((i) =>
      rounds.flatMap((j) => {
        const [x, y] = [tableOf(dataset, left, i), tableOf(dataset, right, j)]
        if (!isWanted(i, j) || !x || !y) return []
        const both = [...x].flatMap(([pair, entry]) => {
          const other = y.get(pair)
          return other ? [[entry, other] as const] : []
        })
        if (both.length === 0) return []
        const share = (differs: (a: Entry, b: Entry) => boolean) =>
          both.filter(([a, b]) => differs(a, b)).length / both.length
        const name = (kind: string) => (kind === 'unrelated' ? 'ohne Bezug' : kind)
        return [
          {
            kind: share((a, b) => name(a.kind) !== name(b.kind)),
            checked: share((a, b) => a.checked !== b.checked),
          },
        ]
      }),
    )
    if (values.length === 0) return null
    const mean = (key: keyof Disagreement) =>
      values.reduce((sum, v) => sum + v[key], 0) / values.length
    return { kind: mean('kind'), checked: mean('checked') }
  }
  const later = (i: number, j: number) => i < j
  const disagreementOf = (dataset: DatasetName) => ({
    heute: compare(dataset, 'einzeln', 'einzeln', later),
    buendel: compare(dataset, 'buendel', 'buendel', later),
    zwischen: compare(dataset, 'einzeln', 'buendel', () => true),
  })

  const costOf = (variant: Variant): Cost => {
    const all = of(variant)
    const usage = all.map((r) => r.usage).reduce(addTokens, NO_TOKENS)
    const total = (key: 'readMs' | 'writeMs') =>
      all.some((r) => r[key] === null) ? null : all.reduce((sum, r) => sum + (r[key] ?? 0), 0)
    return {
      requests: all.length,
      corrections: all.reduce((sum, r) => sum + Math.max(0, r.usage.calls - 1), 0),
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      ms: all.reduce((sum, r) => sum + r.ms, 0),
      readMs: total('readMs'),
      writeMs: total('writeMs'),
    }
  }
  const failed = (variant: Variant) => of(variant).filter((r) => r.failure !== null).length
  return {
    complete,
    known,
    missed: real
      .filter((k) => isStable(k) && k.outcomes.buendel.includes('übersehen'))
      .map((k) => k.id),
    unstable: real.filter((k) => !isStable(k)).map((k) => k.id),
    failed: { einzeln: failed('einzeln'), buendel: failed('buendel') },
    disagreement: { lauf3: disagreementOf('lauf3'), gelabelt: disagreementOf('gelabelt') },
    cost: { einzeln: costOf('einzeln'), buendel: costOf('buendel') },
  }
}

const number = (n: number) => Math.round(n).toLocaleString('de-DE')
const percent = (share: number) =>
  `${(share * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`

export function renderJudgement(meta: BundleMeta, j: Judgement): string {
  const names = { einzeln: 'Heute', buendel: `Bündel bis ${meta.size}` }
  const list = (ids: readonly string[]) => ids.join(', ') || 'keine'
  const share = (d: Disagreement | null) =>
    d ? `${percent(d.kind)} (Gegenprüfung ja/nein: ${percent(d.checked)})` : 'nicht berechenbar'
  const minutes = (ms: number | null) =>
    ms === null ? 'unbekannt' : `${(ms / 60_000).toFixed(1).replace('.', ',')} min`
  const worse = j.failed.buendel > j.failed.einzeln
  return [
    ...(j.complete ? [] : ['**Unvollständig, noch kein Urteil.**', '']),
    `- Regel 1, heute in allen Runden gefunden, im Bündel übersehen: ${list(j.missed)}`,
    `- Regel 2, heute selbst nicht immer gefunden: ${list(j.unstable)}`,
    `- Regel 3, gescheiterte Aufrufe: heute ${j.failed.einzeln}, Bündel ${j.failed.buendel}${worse ? ', verletzt' : ''}`,
    ...meta.datasets.flatMap((dataset) => {
      const d = j.disagreement[dataset]
      return [
        `- Regel 4, ${dataset}, andere Einordnung: heute gegen heute ${share(d.heute)}, ` +
          `Bündel gegen Bündel ${share(d.buendel)}, heute gegen Bündel ${share(d.zwischen)}`,
      ]
    }),
    `- Nicht geprüft, weil nicht angeboten oder nicht zugeordnet: ${list(meta.missing)}`,
    '',
    '| Variante | Aufrufe | Rückfragen | Tokens ein | Tokens aus | Zeit | Lesen | Schreiben |',
    '|---|---|---|---|---|---|---|---|',
    ...VARIANTS.map((variant) => {
      const c = j.cost[variant]
      return (
        `| ${names[variant]} | ${c.requests} | ${c.corrections} | ${number(c.inputTokens)} | ` +
        `${number(c.outputTokens)} | ${minutes(c.ms)} | ${minutes(c.readMs)} | ${minutes(c.writeMs)} |`
      )
    }),
    '',
    '| Paar | Erwartet | Heute | Bündel |',
    '|---|---|---|---|',
    ...j.known.map((k) => {
      const cell = (variant: Variant) =>
        k.outcomes[variant].map((o, i) => `${k.kinds[variant][i] ?? '–'} (${o})`).join(', ')
      return `| ${k.id} | ${k.expected} | ${cell('einzeln')} | ${cell('buendel')} |`
    }),
  ].join('\n')
}
