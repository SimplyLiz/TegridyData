/**
 * Mehrere Aussagen einer Passage in einem Aufruf einordnen: Übersieht das Modell dann Konflikte?
 * Plan und Regeln: docs/plans/2026-12-16-bundled-classification.md
 *
 * pnpm versuch:buendel [--nur lauf3]               Größen und beurteilte Paare, ohne Modell
 * pnpm versuch:buendel --auswerten <datei>         Auswertung eines Laufs, auch eines halben
 *
 * Echter Lauf auf LisaPC, etwa 1,5 Stunden, vorher mit den anderen Sitzungen abstimmen:
 *
 * NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "…" -- \
 *   pnpm versuch:buendel --echt [--groesse 3] [--runden 3] [--nur lauf3|gelabelt] [--weiter <datei>]
 *
 * Ohne `--nur lauf3` braucht es ein laufendes Ollama für die Ähnlichkeit der Passagen. Ein anderes
 * Modell als das auf LisaPC kennt das Skript absichtlich nicht.
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { CLASSIFY_PROMPT, claimLine, classifyInput } from '../../src/claims/relate.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { devSplit, main } from '../variants/cli.ts'
import { appendLine } from '../variants/format.ts'
import { lisaPc, requireReachable } from '../variants/lisapc.ts'
import { bundleCall } from './bundle.ts'
import { bundlesOf, labelledTasks, type StoredTasks, storedTasks } from './bundle-data.ts'
import {
  type BundleMeta,
  DATASETS,
  type Dataset,
  inputHashOf,
  judge,
  type KnownPair,
  openBundleRun,
  readBundleLog,
  renderJudgement,
  runBundles,
  timedFetch,
} from './bundle-runner.ts'
import { labelledPairs, RUN3 } from './check-pairs.ts'
import { inputDocuments, inputHash, readLog } from './format.ts'
import { relateInput } from './relate-format.ts'
import { passageSimilarity } from './relate-runner.ts'
import { gitSha } from './runner.ts'

const CONFLICTS = ['widerspricht', 'löst ab', 'unklar']
const number = (n: number) => n.toLocaleString('de-DE')
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

/** Die Tabelle aus dem Plan, dazu die Größe mit dem wirklichen Prompt und Aufbau der Bündel. */
function printSizes(
  title: string,
  { documents, tasks }: Pick<Dataset, 'documents' | 'tasks'>,
): void {
  console.log(`\n${title}`)
  let today = 0
  for (const size of [1, 2, 3, 4, Infinity]) {
    const bundles = bundlesOf(tasks, Math.min(size, tasks.length))
    const pairs = bundles.map((b) => sum(b.map((t) => t.candidates.length)))
    const planned = sum(
      bundles.map(([first, ...others]) => {
        if (!first) return 0
        const all = [first, ...others].flatMap((t) => t.candidates)
        const { user } = classifyInput(documents, first.claim, [...new Set(all)])
        const lines = others.map(({ claim }) => claimLine(documents, claim, 1).length + 14)
        return CLASSIFY_PROMPT.length + user.length + sum(lines)
      }),
    )
    const built = sum(
      bundles.map((b) => {
        const { system, user } = bundleCall(documents, b).request
        return system.length + user.length
      }),
    )
    if (size === 1) today = planned
    const share = (chars: number) => `${((100 * chars) / today).toFixed(1).replace('.', ',')} %`
    const name = size === Infinity ? 'ganze Passage' : size === 1 ? 'heute, 1' : `bis ${size}`
    console.log(
      `${name}: ${number(planned)} Zeichen (${share(planned)}), ${bundles.length} Aufrufe, ` +
        `${number(sum(pairs))} Paare, höchstens ${Math.max(...pairs)} je Aufruf` +
        (size === 1 ? '' : `, gebaut ${number(built)} (${share(built)})`),
    )
  }
}

function printKnown(known: readonly KnownPair[]): void {
  const real = known.filter((k) => k.isReal)
  console.log(`${known.length} beurteilte Paare, ${real.length} echte Konflikte:`)
  for (const { id, expected } of real) console.log(`- ${id}: ${expected}`)
}

async function labelled(
  source: string,
): Promise<{ dataset: Dataset; known: KnownPair[]; missing: string[] }> {
  const split = devSplit()
  const documents = inputDocuments(split)
  const log = readLog(source)
  if (log.meta.inputHash !== inputHash(documents)) {
    throw new Error('Dokumente oder Zerlegung haben sich seit dem Lauf der Aussagen geändert')
  }
  const input = relateInput(documents, log)
  const { pairs, unmatched } = labelledPairs(split, input)
  const similarity = await passageSimilarity(input.documents, ollamaEmbedder())
  const { tasks, pairIds, missing } = labelledTasks(input, pairs, similarity)
  return {
    dataset: { name: 'gelabelt', documents: input.documents, tasks },
    known: pairs.flatMap(({ id, expected }) => {
      const pair = pairIds.get(id)
      if (!pair) return []
      const isReal = CONFLICTS.includes(expected.kind)
      return [{ id, dataset: 'gelabelt', pair, expected: expected.kind, isReal }]
    }),
    missing: [...missing, ...unmatched.map((u) => u.id)],
  }
}

/** Die neun beurteilten Konflikte aus Lauf 3, soweit sie durch das Einordnen gingen. */
function run3Known({ stored }: StoredTasks): KnownPair[] {
  return [...stored].flatMap(([pair, { id }]) => {
    const expected = RUN3[id]
    if (!expected) return []
    const { kind } = expected
    const isReal = CONFLICTS.includes(kind)
    return [{ id: `lauf3-${id.slice(0, 8)}`, dataset: 'lauf3', pair, expected: kind, isReal }]
  })
}

await main(async (signal) => {
  const results = join(import.meta.dirname, 'results')
  const { values } = parseArgs({
    options: {
      daten: { type: 'string', default: join(homedir(), '.cache/everlast/data3') },
      aussagen: { type: 'string', default: join(results, '2026-12-15T23-33-38.044Z.jsonl') },
      echt: { type: 'boolean', default: false },
      groesse: { type: 'string', default: '3' },
      runden: { type: 'string', default: '3' },
      nur: { type: 'string' },
      weiter: { type: 'string' },
      auswerten: { type: 'string' },
    },
  })
  if (values.auswerten !== undefined) {
    const log = readBundleLog(values.auswerten)
    console.log(renderJudgement(log.meta, judge(log)))
    return
  }
  const [size, rounds] = [Number(values.groesse), Number(values.runden)]
  if (!Number.isInteger(size) || size < 2) throw new Error('--groesse: ganze Zahl ab 2')
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error('--runden: ganze Zahl ab 1')
  const { nur } = values
  if (nur !== undefined && !DATASETS.some((name) => name === nur)) {
    throw new Error(`--nur kennt ${DATASETS.join(' und ')}`)
  }
  const path = join(values.daten, 'everlast.db')
  const stored = storedTasks(path)
  if (!values.echt) {
    printSizes('Wie im Plan gerechnet', storedTasks(path, { asTable: true }))
    printSizes('Ein vertauschtes Paar richtig zugeordnet', stored)
    printKnown(run3Known(stored))
    if (nur !== 'lauf3') {
      const { dataset, known, missing } = await labelled(values.aussagen)
      printSizes('Passagen mit gelabelten Paaren', dataset)
      printKnown(known)
      console.log(`Nicht prüfbar: ${missing.join(', ') || 'keine'}`)
    }
    console.log('\nTrockenlauf, kein Modell aufgerufen. Echter Lauf auf LisaPC: --echt')
    return
  }

  const datasets: Dataset[] = []
  const known: KnownPair[] = []
  const missing: string[] = []
  if (nur !== 'gelabelt') {
    datasets.push({ name: 'lauf3', documents: stored.documents, tasks: stored.tasks })
    known.push(...run3Known(stored))
  }
  if (nur !== 'lauf3') {
    const found = await labelled(values.aussagen)
    datasets.push(found.dataset)
    known.push(...found.known)
    missing.push(...found.missing)
  }
  const access = lisaPc()
  await requireReachable(access, signal)
  const timed = timedFetch()
  const model = openAiStructuredModel({ ...access, fetch: timed.fetch })
  const startedAt = new Date().toISOString()
  const meta: BundleMeta = {
    type: 'meta',
    model: model.name,
    size,
    rounds,
    datasets: datasets.map((d) => d.name),
    inputHash: inputHashOf(datasets, size),
    known,
    missing,
    gitSha: gitSha(),
    startedAt,
  }
  mkdirSync(results, { recursive: true })
  const file = values.weiter ?? join(results, `buendel-${startedAt.replaceAll(':', '-')}.jsonl`)
  const done = openBundleRun(file, meta, values.weiter !== undefined)
  const real = known.filter((k) => k.isReal).length
  console.log(`${file}\n${known.length} beurteilte Paare, davon ${real} echte Konflikte`)
  if (missing.length > 0) console.log(`Nicht prüfbar: ${missing.join(', ')}`)
  try {
    await runBundles({
      datasets,
      size,
      rounds,
      model,
      takeTimes: timed.take,
      done,
      signal,
      write(row) {
        appendLine(file, row)
        const outcome = row.error === null ? `${row.pairs} Paare` : `gescheitert: ${row.error}`
        console.log(
          `Runde ${row.round} ${row.dataset} ${row.variant} ${row.call}: ` +
            `${(row.ms / 1000).toFixed(1)} s, ${row.usage.calls} Anfragen, ${outcome}`,
        )
      },
    })
  } finally {
    const log = readBundleLog(file)
    const judgement = judge(log)
    console.log(`\n${renderJudgement(log.meta, judgement)}`)
    if (!judgement.complete) console.log(`\nFortsetzen mit denselben Angaben und --weiter ${file}`)
  }
})
