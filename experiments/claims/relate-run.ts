/**
 * Schritt 6 über die Aussagen eines fertigen Laufs von `versuch:aussagen`: Welche Relationen findet
 * das Modell? Alle Entwicklungsdokumente liegen in einem Bestand und kommen nacheinander hinzu.
 *
 * NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "…" -- \
 *   pnpm versuch:paare <aussagen.jsonl> [--weiter <datei>]
 *
 * Schreibt jede Aussage sofort nach `results/`. `--weiter` wiederholt Gescheitertes und holt
 * Fehlendes nach. Braucht ein laufendes Ollama für die Ähnlichkeit der Passagen.
 */
import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { RELATE_VERSION } from '../../src/claims/relate.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { devSplit, main } from '../variants/cli.ts'
import { appendLine } from '../variants/format.ts'
import { lisaPc } from '../variants/lisapc.ts'
import { inputDocuments, inputHash, readLog } from './format.ts'
import { relateInput, relateInputHash } from './relate-format.ts'
import { openRelateRun, passageSimilarity, runRelations } from './relate-runner.ts'
import { gitSha } from './runner.ts'

await main(async (signal) => {
  const { values, positionals } = parseArgs({
    options: { weiter: { type: 'string' } },
    allowPositionals: true,
  })
  const [source] = positionals
  if (!source) throw new Error('Aufruf: pnpm versuch:paare <aussagen.jsonl> [--weiter <datei>]')
  const documents = inputDocuments(devSplit())
  const log = readLog(source)
  if (log.meta.inputHash !== inputHash(documents)) {
    throw new Error('Dokumente oder Zerlegung haben sich seit dem Lauf der Aussagen geändert')
  }
  const input = relateInput(documents, log)
  const model = openAiStructuredModel(lisaPc())
  const embedder = ollamaEmbedder()
  const similarity = await passageSimilarity(input.documents, embedder)
  const startedAt = new Date().toISOString()
  const dir = join(import.meta.dirname, 'results')
  mkdirSync(dir, { recursive: true })
  const path = values.weiter ?? join(dir, `paare-${startedAt.replaceAll(':', '-')}.jsonl`)
  const done = openRelateRun(
    path,
    {
      type: 'meta',
      model: model.name,
      embedder: embedder.model,
      relateVersion: RELATE_VERSION,
      inputHash: relateInputHash(input),
      claims: basename(source),
      gitSha: gitSha(),
      startedAt,
    },
    values.weiter !== undefined,
  )
  console.log(path)
  let count = done.size
  let failed = 0
  await runRelations({
    input,
    model,
    similarity,
    done,
    signal,
    write(row) {
      appendLine(path, row)
      count++
      if (row.error !== null) failed++
      const kinds = Map.groupBy(row.relations, (r) => r.kind)
      const found = [...kinds].map(([kind, list]) => `${list.length} ${kind}`).join(', ')
      console.log(
        `${count}/${input.claims.length} ${row.claimId}: ${(row.ms / 1000).toFixed(1)} s, ` +
          `${row.usage.calls} Aufrufe, ` +
          (row.error === null ? found || 'keine Kandidaten' : `gescheitert: ${row.error}`),
      )
    },
  })
  if (signal.aborted) console.log('Abgebrochen.')
  if (failed > 0) console.log(`${failed} Aussagen gescheitert.`)
  if (failed > 0 || signal.aborted) console.log(`Fortsetzen mit ${source} --weiter ${path}`)
})
