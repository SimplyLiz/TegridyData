/**
 * Diagnose der Gegenprüfung: Liegen falsche Konflikte am Modell, am fehlenden Thinking oder an der
 * Definition von „löst ab“? Bericht: docs/checks/2026-12-16-second-check-diagnosis.md
 *
 * pnpm versuch:diagnose --teil pruefung|einordnung [--variante V0|V1|V2] [--thinking] [--nur <paar>]
 *   [--gespeicherte] [--wiederholungen 3] [--modell <name>] [--weiter <datei>] --echt
 *
 * Ohne `--echt` läuft kein Modell. `--weiter` überspringt fertige Zeilen, gescheiterte eingeschlossen.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { Budget, budgetPath } from '../../src/admin/budget.ts'
import { RELATE_VERSION } from '../../src/claims/relate.ts'
import { consoleLog } from '../../src/log.ts'
import { isClaudeModel } from '../../src/model/claude.ts'
import { claudeStructuredModel } from '../../src/model/claude-structured.ts'
import { openAiStructuredModel, type StructuredModel } from '../../src/model/structured.ts'
import { devSplit, main } from '../variants/cli.ts'
import { appendLine, cutUnfinishedLine } from '../variants/format.ts'
import { lisaPc, requireReachable } from '../variants/lisapc.ts'
import { labelledPairs, run3Pairs, STRESS, storedPairs } from './check-pairs.ts'
import { requestOf, runChecks } from './check-runner.ts'
import { classifyCases } from './classify-cases.ts'
import {
  classify,
  claudeReplies,
  type DiagnosisRow,
  isStored,
  promptOf,
  type Reply,
  rowKey,
  thinkingFetch,
  VARIANTS,
  withVariant,
} from './diagnose.ts'
import { inputDocuments, inputHash, readLog } from './format.ts'
import { relateInput } from './relate-format.ts'
import { gitSha } from './runner.ts'

const THINKING_TOKENS = 24_000
const THINKING_MS = 1_200_000

function checkPairs(results: string) {
  const split = devSplit()
  const documents = inputDocuments(split)
  const log = readLog(join(results, '2026-12-15T23-33-38.044Z.jsonl'))
  if (log.meta.inputHash !== inputHash(documents)) throw new Error('Dokumente haben sich geändert')
  const found = [
    run3Pairs(join(homedir(), '.cache/everlast/data3/everlast.db')),
    storedPairs(stressPath(), 'stress', STRESS),
    labelledPairs(split, relateInput(documents, log)),
  ]
  const unmatched = found.flatMap((f) => f.unmatched)
  if (unmatched.length > 0) throw new Error(`Nicht zugeordnet: ${JSON.stringify(unmatched)}`)
  return found.flatMap((f) => f.pairs)
}

/** Der Adapter spricht fest mit api.anthropic.com. Ein Lease von Keymaster gilt nur am lokalen Gateway. */
function leasedFetch(gateway: string | undefined): typeof fetch {
  const base = new URL(gateway ?? '')
  if (base.hostname !== '127.0.0.1' && base.hostname !== 'localhost') {
    throw new Error('Claude läuft hier nur über einen Lease: keymaster exec --lease NAME')
  }
  return (url, init) => {
    const { pathname, search } = new URL(String(url))
    return fetch(`${base.href.replace(/\/$/, '')}${pathname}${search}`, init)
  }
}

const stressPath = () =>
  join(import.meta.dirname, '../variants/results/audit-stress-b683a801-db891df5.wissen/ancs.db')

await main(async (signal) => {
  const { values } = parseArgs({
    options: {
      teil: { type: 'string', default: 'pruefung' },
      variante: { type: 'string', multiple: true, default: [...VARIANTS] },
      thinking: { type: 'boolean', default: false },
      nur: { type: 'string', multiple: true, default: [] },
      gespeicherte: { type: 'boolean', default: false },
      wiederholungen: { type: 'string', default: '3' },
      modell: { type: 'string', default: 'qwen4-35b-a3b' },
      weiter: { type: 'string' },
      echt: { type: 'boolean', default: false },
    },
  })
  const { teil, thinking, nur, gespeicherte, modell, weiter, echt } = values
  const variants = VARIANTS.filter((v) => values.variante.includes(v))
  const repetitions = Number(values.wiederholungen)
  if (variants.length === 0 || !(repetitions >= 1)) throw new Error('Variante oder Wiederholungen')
  if (teil !== 'pruefung' && teil !== 'einordnung') throw new Error('--teil pruefung|einordnung')
  const isClaude = modell.startsWith('claude-')
  if (isClaude && teil === 'einordnung') throw new Error('Nur für Qwen vorgesehen')
  if (isClaude && thinking !== (modell === 'claude-sonnet-5-5')) {
    throw new Error('Wie in der App: Sonnet nur mit --thinking, Haiku nur ohne')
  }

  const results = join(import.meta.dirname, 'results')
  const wanted = (id: string) => nur.length === 0 || nur.includes(id)
  const pairs =
    teil === 'pruefung'
      ? checkPairs(results).filter((p) => wanted(p.id) && (!gespeicherte || isStored(p)))
      : []
  const cases = teil === 'einordnung' ? classifyCases(stressPath()).filter((c) => wanted(c.id)) : []

  if (!echt) {
    for (const pair of pairs) {
      const { system, user } = await requestOf(pair)
      for (const variant of variants) promptOf(variant, system)
      const places = [...user.matchAll(/^Titel: (.*)$/gm)].map((m) => m[1]).join(' · ')
      console.log(`${pair.id} (${pair.note}): erwartet ${pair.expected.kind}\n  ${places}`)
    }
    for (const c of cases) {
      const missing = new AbortController()
      const probe: StructuredModel = {
        name: 'trocken',
        generate: ({ user }) => Promise.reject(new Error(`${user.length} Zeichen`)),
      }
      for (const withRegister of [false, true]) {
        const row = await classify(probe, c, withRegister, missing.signal)
        console.log(`${c.id} Register ${withRegister ? 'ja' : 'nein'}: ${row.error}`)
      }
      for (const t of c.targets) {
        const claim = c.candidates.find((k) => k.id === t.claimId)
        console.log(`  ${t.pairId}: ${claim?.subject} = ${claim?.value}, erwartet ${t.expected}`)
      }
      console.log(`  ${c.candidates.length} Kandidaten`)
    }
    const calls = (pairs.length * variants.length + cases.length * 2) * repetitions
    console.log(
      `${pairs.length} Paare, ${cases.length} Einordnungen, ${calls} Aufrufe. Trockenlauf.`,
    )
    return
  }

  const startedAt = new Date().toISOString()
  let replies: Reply[] = []
  const claude = isClaude ? claudeReplies(leasedFetch(process.env.ANTHROPIC_BASE_URL)) : null
  const model = (() => {
    if (isClaude) {
      if (!isClaudeModel(modell)) throw new Error(`${modell}: unbekannt`)
      const apiKey = process.env.ANTHROPIC_API_KEY
      if (!apiKey) throw new Error('ANTHROPIC_API_KEY fehlt')
      const budget = new Budget({ path: budgetPath(), run: `diagnose ${startedAt}` })
      const plain = claudeStructuredModel({
        model: modell,
        apiKey: () => apiKey,
        budget,
        useCase: 'gegenpruefung',
        log: consoleLog,
        fetch: claude?.fetch ?? leasedFetch(process.env.ANTHROPIC_BASE_URL),
      })
      return claude?.wrap(plain) ?? plain
    }
    return openAiStructuredModel({
      ...lisaPc(),
      model: modell,
      fetch: thinkingFetch(thinking, (reply) => replies.push(reply)),
      ...(thinking ? { maxTokens: THINKING_TOKENS } : {}),
    })
  })()
  if (!isClaude) await requireReachable({ ...lisaPc(), model: modell }, signal)

  const name = `diagnose-${teil}-${modell}${thinking ? '-thinking' : ''}`
  const path = weiter ?? join(results, `${name}-${startedAt.replaceAll(':', '-')}.jsonl`)
  const done = new Set<string>()
  if (weiter) {
    cutUnfinishedLine(path)
    for (const line of readFileSync(path, 'utf8').trim().split('\n')) {
      const row = JSON.parse(line)
      if (row.type === 'gegenpruefung') done.add(rowKey(row))
      if (row.type === 'einordnung') done.add(`${row.caseId}|${row.withRegister}|${row.repetition}`)
    }
  }
  const meta = { type: 'meta', teil, modell, thinking, variants, repetitions, nur, gespeicherte }
  const line = { ...meta, relateVersion: RELATE_VERSION, gitSha: gitSha(), startedAt }
  if (weiter) appendLine(path, { ...line, type: 'fortgesetzt' })
  else writeFileSync(path, `${JSON.stringify(line)}\n`, { flag: 'wx' })
  console.log(path)

  const timeoutMs = thinking ? THINKING_MS : undefined
  // Wiederholung außen: Bricht der Lauf ab, sind die fertigen Durchgänge vollständig vergleichbar.
  for (let repetition = 1; repetition <= repetitions; repetition++) {
    for (const pair of pairs) {
      for (const variant of variants) {
        const at = { model: modell, variant, thinking, repetition, pairId: pair.id }
        if (signal.aborted || done.has(rowKey(at))) continue
        replies = []
        let limited = false
        await runChecks({
          pairs: [pair],
          model: withVariant(model, variant),
          signal,
          timeoutMs,
          write(row) {
            if (claude) replies = claude.take()
            const full: DiagnosisRow = { ...row, variant, thinking, repetition, replies }
            limited = isClaude && row.error !== null && /[Ll]imit|freigegeben/.test(row.error)
            appendLine(path, full)
            const rules = row.beforeRules === row.result ? '' : ` (vor Regeln ${row.beforeRules})`
            console.log(
              `${repetition} ${variant} ${pair.id}: ${row.error ?? row.result}${rules}, ` +
                `erwartet ${row.expected}, ${Math.round(row.ms / 1000)} s`,
            )
          },
        })
        if (limited) throw new Error('Das Kostenlimit lehnt Aufrufe ab, Teilergebnis liegt vor')
      }
    }
    for (const c of cases) {
      for (const withRegister of [false, true]) {
        if (signal.aborted || done.has(`${c.id}|${withRegister}|${repetition}`)) continue
        replies = []
        const row = await classify(model, c, withRegister, signal, timeoutMs)
        if (signal.aborted) return
        appendLine(path, { ...row, repetition, replies })
        const kinds = row.targets.map((t) => `${t.pairId} ${t.kind} (erwartet ${t.expected})`)
        console.log(
          `${repetition} Register ${withRegister ? 'ja' : 'nein'}: ${row.error ?? kinds.join(', ')}, ` +
            `weitere ${row.others.length}, ${Math.round(row.ms / 1000)} s`,
        )
      }
    }
  }
})
