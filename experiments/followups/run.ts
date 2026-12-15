/**
 * Findet die Suche mehr Belege, wenn das Modell Folgefragen umformuliert? Nur Vektorsuche,
 * selbst geschriebene Gespräche zu Entwicklungsfällen.
 *
 * keymaster exec LISAPC_API_KEY --reason "…" -- pnpm versuch:folgefragen
 * NODE_EXTRA_CA_CERTS zeigt auf das Zertifikat der Heimnetz-CA.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { loadSplit, type Split } from '../../evals/load.ts'
import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { indexPassages, KS, measureRanking, vectorOrder } from '../embeddings/experiment.ts'
import { FOLLOW_UPS } from './cases.ts'

const apiKey = process.env.LISAPC_API_KEY
if (!apiKey) throw new Error('LISAPC_API_KEY fehlt')
const dev = loadSplit('dev')
if (dev.errors.length > 0) throw new Error(dev.errors.join('\n'))
const model = openAiCompatibleModel({
  baseUrl: process.env.LISAPC_URL || 'https://lisa-linux.local:8080/v1',
  apiKey,
  model: process.env.LISAPC_MODEL || 'qwen4-35b-a3b',
})

const byId = new Map(dev.families.flatMap((f) => f.cases).map((c) => [c.id, c]))
const [first] = dev.families
if (!first) throw new Error('Keine Entwicklungsfälle')
const cases = FOLLOW_UPS.map((f) => {
  const c = byId.get(f.caseId)
  if (!c) throw new Error(`${f.caseId} ist kein Entwicklungsfall`)
  return c
})

const rewritten: { question: string; ms: number; error: string | null }[] = []
for (const f of FOLLOW_UPS) {
  const started = Date.now()
  let question = f.question
  let error: string | null = null
  try {
    question =
      (await model.searchQuestion?.(f.question, f.history, AbortSignal.timeout(60_000))) ?? question
  } catch (cause) {
    const reason = (cause as Error).cause
    error = reason ? `${cause} (${reason})` : String(cause)
  }
  rewritten.push({ question, ms: Date.now() - started, error })
}

const embedder = ollamaEmbedder()
const all = indexPassages(dev, 'titel+pfad+text')
async function measure(questions: string[]) {
  // Alle Fälle in einer Familie, die Dokumente bleiben vollständig.
  const asked = cases.map((c, i) => ({ ...c, question: questions[i] ?? '' }))
  const split: Split = {
    ...dev,
    families: dev.families.map((f) => ({ ...f, cases: f === first ? asked : [] })),
  }
  const { order } = await vectorOrder(split, embedder, all)
  return measureRanking(split, all, order)
}
const reports = {
  'Folgefrage roh': await measure(FOLLOW_UPS.map((f) => f.question)),
  umformuliert: await measure(rewritten.map((r) => r.question)),
  'Frage des Falls': await measure(cases.map((c) => c.question)),
}

const worst = (report: (typeof reports)['umformuliert'], id: string) =>
  Math.max(...report.ranks.filter((r) => r.caseId === id).map((r) => r.rank))
FOLLOW_UPS.forEach((f, i) => {
  const r = rewritten[i]
  const ranks = Object.values(reports).map((report) => worst(report, f.caseId))
  console.log(
    `[${f.kind}] ${f.question}\n  → ${r?.error ?? r?.question}  (${r?.ms} ms, schlechtester Rang ${ranks.join(' / ')})`,
  )
})
console.log(`\n${all.length} Passagen, Belege unter den ersten k = ${KS.join(', ')}`)
for (const [name, report] of Object.entries(reports))
  console.log(
    `${name.padEnd(16)} ${KS.map((k) => `${report.recall[k]?.found}/${report.recall[k]?.total}`).join('  ')}  MRR ${report.mrr.toFixed(3)}`,
  )

const dir = new URL('./results/', import.meta.url)
await mkdir(dir, { recursive: true })
const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
const rows = FOLLOW_UPS.map((f, i) => ({ ...f, rewritten: rewritten[i] }))
await writeFile(file, `${JSON.stringify({ model: model.name, rows, reports }, null, 2)}\n`)
console.log(file.pathname)
