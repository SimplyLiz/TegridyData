/**
 * Versuch 3: Welche Stichwortsuche hilft der Vektorsuche? Nur Entwicklungsfälle, dazu getrennt
 * ausgewiesene Proben.
 *
 * Lokal, ohne Schlüssel: pnpm versuch:stichworte
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { loadSplit } from '../../evals/load.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { indexPassages, KS, vectorOrder } from '../embeddings/experiment.ts'
import {
  CHECKS,
  compareCases,
  type Fusion,
  KEYWORD_VARIANTS,
  measureAll,
  PLAIN_RRF,
  type Row,
} from './experiment.ts'
import { probeSplit } from './probes.ts'

const dev = loadSplit('dev')
if (dev.errors.length > 0) {
  console.error(dev.errors.join('\n'))
  process.exit(1)
}

const embedder = ollamaEmbedder()
const show = (rank: number | undefined) => (Number.isFinite(rank) ? String(rank) : '-')

async function measure(title: string, split: typeof dev, fusions: Fusion[]): Promise<Row[]> {
  const all = indexPassages(split, 'titel+pfad+text')
  const { order } = await vectorOrder(split, embedder, all)
  const rows = measureAll(split, all, order, fusions)
  const first = rows[0]?.report
  console.log(`\n${title}: ${first?.passages} Passagen, ${first?.evidence} Belegstellen`)
  console.log(
    `${'k'.padEnd(52)}${KS.map((k) => String(k).padStart(4)).join('')}    MRR   Fälle k=5 (besser/schlechter als Zeile 1, p)`,
  )
  for (const { name, report } of rows) {
    const c = compareCases(first as Row['report'], report, 5)
    console.log(
      name.padEnd(52) +
        KS.map((k) => String(report.recall[k]?.found).padStart(4)).join('') +
        `  ${report.mrr.toFixed(3)}  ${c.better}/${c.worse}, p=${c.p.toFixed(3)}`,
    )
  }
  return rows
}

const rows = await measure('Entwicklungsfälle', dev, [PLAIN_RRF, ...CHECKS])

const report = (name: string) => rows.find((r) => r.name === name)?.report as Row['report']
console.log('\nStichwortsuchen untereinander, Fälle besser/schlechter')
for (const [from, to] of [
  ['unicode61, remove_diacritics 2', 'Stamm mit Kennungen'],
  ['Stamm mit Kennungen', 'Trigramm, einzeln'],
  ['Vektor + Stamm mit Kennungen', 'Vektor + Trigramm, einzeln'],
] as const)
  for (const k of [5, 10]) {
    const c = compareCases(report(from), report(to), k)
    console.log(`${from} → ${to}, k=${k}: ${c.better}/${c.worse}, p=${c.p.toFixed(3)}`)
  }

const base = rows[0]?.report.ranks ?? []
console.log('\nVerschobene Belege, Vektor → gemischt (einfache RRF), nur wo ein Rang über 3 liegt')
for (const { name, report } of rows.slice(
  1 + KEYWORD_VARIANTS.length,
  1 + 2 * KEYWORD_VARIANTS.length,
)) {
  const moved = report.ranks
    .map((r, i) => ({ id: `${r.caseId}/${r.evidenceId}`, from: base[i]?.rank ?? 0, to: r.rank }))
    .filter((m) => m.from !== m.to && Math.max(m.from, m.to) > 3)
  const list = (better: boolean) =>
    moved
      .filter((m) => m.to < m.from === better)
      .map((m) => `${m.id} ${show(m.from)}→${show(m.to)}`)
      .join(', ') || 'keine'
  console.log(`\n${name}\n  besser: ${list(true)}\n  schlechter: ${list(false)}`)
}

const probes = await measure('Proben, selbst geschrieben, kein Messwert', probeSplit(dev), [
  PLAIN_RRF,
])
console.log('\nRang je Probe')
for (const { name, report } of probes)
  console.log(name.padEnd(52) + report.ranks.map((r) => show(r.rank).padStart(4)).join(''))

const dir = new URL('./results/', import.meta.url)
await mkdir(dir, { recursive: true })
const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
await writeFile(file, `${JSON.stringify({ model: embedder.model, rows, probes }, null, 2)}\n`)
console.log(`\n${file.pathname}`)
