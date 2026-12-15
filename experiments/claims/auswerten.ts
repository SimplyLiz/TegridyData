/**
 * Deckung der Belegstellen durch die Aussagen eines Laufs. Ohne Netz und Schlüssel.
 *
 * pnpm versuch:aussagen:auswerten <datei>
 */
import { devSplit, main } from '../variants/cli.ts'
import { evaluate, renderReport } from './evaluate.ts'
import { inputDocuments, inputHash, readLog } from './format.ts'

await main(() => {
  const [path, ...rest] = process.argv.slice(2)
  if (!path || rest.length > 0) throw new Error('Aufruf: pnpm versuch:aussagen:auswerten <datei>')
  const split = devSplit()
  const documents = inputDocuments(split)
  const log = readLog(path)
  const { model, extractVersion, gitSha, startedAt } = log.meta
  if (log.meta.inputHash !== inputHash(documents)) {
    throw new Error('Dokumente oder Zerlegung haben sich seit dem Lauf geändert')
  }
  console.log(`# Aussagen\n
Modell ${model}, Prompts ${extractVersion.slice(0, 8)}, Code ${gitSha.replace(/^(.{7})[0-9a-f]+/, '$1')}, Start ${startedAt}\n`)
  console.log(renderReport(documents, log, evaluate(split, documents, log)))
})
