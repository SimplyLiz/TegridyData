/**
 * Schritt 5 über alle Entwicklungsdokumente: Welche Aussagen findet das Modell?
 *
 * NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "…" -- \
 *   pnpm versuch:aussagen [--weiter <datei>]
 *
 * Schreibt jede Passage sofort nach `results/`. `--weiter` wiederholt Gescheitertes und holt
 * Fehlendes nach. Auswerten: pnpm versuch:aussagen:auswerten <datei>
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { EXTRACT_VERSION } from '../../src/claims/extract.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { devSplit, main } from '../variants/cli.ts'
import { appendLine } from '../variants/format.ts'
import { lisaPc } from '../variants/lisapc.ts'
import { inputDocuments, inputHash } from './format.ts'
import { openRun, runExtraction } from './runner.ts'

function gitSha(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
  const changed = git('status', '--porcelain', '--untracked-files=no') !== ''
  return git('rev-parse', 'HEAD') + (changed ? '-geändert' : '')
}

await main(async (signal) => {
  const { values } = parseArgs({ options: { weiter: { type: 'string' } } })
  const documents = inputDocuments(devSplit())
  const model = openAiStructuredModel(lisaPc())
  const startedAt = new Date().toISOString()
  const dir = join(import.meta.dirname, 'results')
  mkdirSync(dir, { recursive: true })
  const path = values.weiter ?? join(dir, `${startedAt.replaceAll(':', '-')}.jsonl`)
  const done = openRun(
    path,
    {
      type: 'meta',
      model: model.name,
      extractVersion: EXTRACT_VERSION,
      inputHash: inputHash(documents),
      gitSha: gitSha(),
      startedAt,
    },
    values.weiter !== undefined,
  )
  console.log(path)
  let failed = 0
  await runExtraction({
    documents,
    model,
    done,
    signal,
    write(row) {
      appendLine(path, row)
      if (row.error !== null) failed++
      const place = row.type === 'passage' ? `${row.start}–${row.end}` : 'Bedingungen'
      const count = row.type === 'passage' ? row.claims.length : row.conditions.length
      console.log(
        `${row.document}, ${place}: ${(row.ms / 1000).toFixed(1)} s, ` +
          (row.error === null
            ? `${count} gefunden, ${row.discarded.length} verworfen`
            : `gescheitert: ${row.error}`),
      )
    },
  })
  if (signal.aborted) console.log('Abgebrochen.')
  if (failed > 0) console.log(`${failed} Aufrufe gescheitert.`)
  if (failed > 0 || signal.aborted) console.log(`Fortsetzen mit --weiter ${path}`)
})
