/**
 * Nur die Gegenprüfung, auf festen Paaren, für mehrere Modelle: Wer behält echte Konflikte und lässt
 * Scheinkonflikte weg?
 *
 * pnpm versuch:gegenpruefung [--nur lauf3|gelabelt] [--daten <ordner>] [--aussagen <aussagen.jsonl>]
 *
 * Ohne `--echt` läuft kein Modell: Es zeigt Paare, nicht zugeordnete Paare und die Größe der Eingabe.
 * Echter Lauf, kostet Geld: `--echt --modell <name>`, `--modell` auch mehrfach. Schreibt jedes Paar
 * sofort nach `results/gegenpruefung-….jsonl`.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { Budget, budgetPath } from '../../src/admin/budget.ts'
import { RELATE_VERSION } from '../../src/claims/relate.ts'
import { consoleLog } from '../../src/log.ts'
import { CLAUDE_MODELS, isClaudeModel } from '../../src/model/claude.ts'
import { claudeStructuredModel } from '../../src/model/claude-structured.ts'
import { openAiStructuredModel, type StructuredModel } from '../../src/model/structured.ts'
import { devSplit, main } from '../variants/cli.ts'
import { appendLine } from '../variants/format.ts'
import { lisaPc } from '../variants/lisapc.ts'
import { labelledPairs, type Pairs, run3Pairs } from './check-pairs.ts'
import {
  type CheckRow,
  renderSummary,
  requestChars,
  requestOf,
  runChecks,
  summarize,
} from './check-runner.ts'
import { inputDocuments, inputHash, readLog } from './format.ts'
import { relateInput } from './relate-format.ts'
import { gitSha } from './runner.ts'

/** Claude teilt sich das Kostenlimit mit dem Server, der Schlüssel kommt über `keymaster exec`. */
function modelFor(name: string, run: string): StructuredModel {
  if (!name.startsWith('claude-')) return openAiStructuredModel({ ...lisaPc(), model: name })
  if (!isClaudeModel(name))
    throw new Error(`${name}: unbekannt, möglich: ${CLAUDE_MODELS.join(', ')}`)
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY fehlt')
  const budget = new Budget({ path: budgetPath(), run })
  return claudeStructuredModel({
    model: name,
    apiKey: () => apiKey,
    budget,
    useCase: 'gegenpruefung',
    log: consoleLog,
  })
}

const ORIGINS = ['lauf3', 'gelabelt'] as const

function labelled(source: string): Pairs {
  const split = devSplit()
  const documents = inputDocuments(split)
  const log = readLog(source)
  if (log.meta.inputHash !== inputHash(documents)) {
    throw new Error('Dokumente oder Zerlegung haben sich seit dem Lauf der Aussagen geändert')
  }
  return labelledPairs(split, relateInput(documents, log))
}

const number = (n: number) => n.toLocaleString('de-DE')

await main(async (signal) => {
  const results = join(import.meta.dirname, 'results')
  const { values } = parseArgs({
    options: {
      modell: { type: 'string', multiple: true, default: [] },
      nur: { type: 'string' },
      trocken: { type: 'boolean', default: false },
      echt: { type: 'boolean', default: false },
      daten: { type: 'string', default: join(homedir(), '.cache/everlast/data3') },
      aussagen: { type: 'string', default: join(results, '2026-12-15T23-33-38.044Z.jsonl') },
    },
  })
  const { modell: names, nur, trocken, echt, daten, aussagen } = values
  if (nur !== undefined && !ORIGINS.some((origin) => origin === nur)) {
    throw new Error(`--nur kennt ${ORIGINS.join(' und ')}`)
  }
  if (trocken && echt) throw new Error('Entweder --trocken oder --echt')
  if (echt && names.length === 0) throw new Error('--echt braucht --modell <name>')

  const found = [
    ...(nur === 'gelabelt' ? [] : [run3Pairs(join(daten, 'everlast.db'))]),
    ...(nur === 'lauf3' ? [] : [labelled(aussagen)]),
  ]
  const pairs = found.flatMap((f) => f.pairs)
  const unmatched = found.flatMap((f) => f.unmatched)

  let chars = 0
  for (const pair of pairs) {
    const request = await requestOf(pair)
    const size = requestChars(request)
    chars += size
    const [a, b] = pair.claims
    console.log(
      `${pair.id} (${pair.note}): erwartet ${pair.expected.kind}, ${number(size)} Zeichen\n` +
        [a, b].map((c) => `  ${c.subject} | ${c.attribute} | ${c.value}`).join('\n'),
    )
    if (pair.proof && !request.user.includes(pair.proof)) {
      console.log('  Achtung: Der Beleg aus dem Fallsatz steht nicht in der Eingabe.')
    }
  }
  const counts = ORIGINS.map(
    (origin) => `${pairs.filter((p) => p.origin === origin).length} ${origin}`,
  )
  console.log(`\n${pairs.length} Paare (${counts.join(', ')}), ${number(chars)} Zeichen je Modell`)
  console.log(`Nicht zugeordnet: ${unmatched.length}`)
  for (const { id, reason } of unmatched) console.log(`- ${id}: ${reason}`)
  if (!echt) {
    console.log('Trockenlauf, kein Modell aufgerufen. Echter Lauf: --echt --modell <name>')
    return
  }

  const startedAt = new Date().toISOString()
  const models = names.map((name) => modelFor(name, `gegenpruefung ${startedAt}`))
  mkdirSync(results, { recursive: true })
  const path = join(results, `gegenpruefung-${startedAt.replaceAll(':', '-')}.jsonl`)
  const meta = {
    type: 'meta',
    models: models.map((m) => m.name),
    relateVersion: RELATE_VERSION,
    claims: basename(aussagen),
    unmatched,
    gitSha: gitSha(),
    startedAt,
  }
  writeFileSync(path, `${JSON.stringify(meta)}\n`, { flag: 'wx' })
  console.log(`\n${path}`)
  const rows: CheckRow[] = []
  for (const model of models) {
    await runChecks({
      pairs,
      model,
      signal,
      write(row) {
        rows.push(row)
        appendLine(path, row)
        const rules = row.beforeRules === row.result ? '' : `, vor den Regeln ${row.beforeRules}`
        const outcome = row.error === null ? `${row.result}${rules}` : `gescheitert: ${row.error}`
        console.log(`${row.model} ${row.pairId}: ${outcome}, erwartet ${row.expected}`)
      },
    })
  }
  const summaries = summarize(rows)
  for (const summary of summaries) {
    appendLine(path, { type: 'zusammenfassung', ...summary })
    console.log(`\n${renderSummary(summary)}`)
  }
  if (signal.aborted) console.log('Abgebrochen, die Summen sind unvollständig.')
})
