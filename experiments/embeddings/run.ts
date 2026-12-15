/**
 * Versuch 2: Wie gut findet die Vektorsuche die Belegstellen? Nur Entwicklungsfälle.
 *
 * Lokal, ohne Schlüssel: pnpm versuch:embeddings
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { loadSplit } from '../../evals/load.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { KS, measureVariant, VARIANTS } from './experiment.ts'

const split = loadSplit('dev')
if (split.errors.length > 0) {
  console.error(split.errors.join('\n'))
  process.exit(1)
}

const embedder = ollamaEmbedder()
const reports = []
for (const variant of VARIANTS) {
  const r = await measureVariant(split, embedder, variant)
  reports.push(r)
  console.log(
    `\n${variant}: ${r.passages} Passagen, Dimension ${r.dimension}, ${r.seconds.toFixed(1)} s`,
  )
  console.log(
    `${r.cases} Fälle, ${r.casesWithoutEvidence} ohne Belege, ${r.evidence} Belegstellen, MRR ${r.mrr.toFixed(3)}`,
  )
  for (const k of KS) {
    const a = r.recall[k]
    const c = r.allEvidenceCases[k]
    console.log(
      `  k=${String(k).padEnd(2)} Recall ${a?.found}/${a?.total} = ${((a?.recall ?? 0) * 100).toFixed(1)} %` +
        ` · Zufall ${((r.randomRecall[k] ?? 0) * 100).toFixed(1)} %` +
        ` · Fälle komplett ${c?.found}/${c?.total} = ${((c?.share ?? 0) * 100).toFixed(1)} %`,
    )
  }
  console.log(
    '  Rang > 10:',
    r.over10.map((o) => `${o.caseId}/${o.evidenceId}=${o.rank}`).join(', ') || 'keine',
  )
}

const dir = new URL('./results/', import.meta.url)
await mkdir(dir, { recursive: true })
const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
await writeFile(file, `${JSON.stringify({ model: embedder.model, reports }, null, 2)}\n`)
console.log(`\n${file.pathname}`)
