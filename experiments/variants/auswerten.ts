/**
 * Messung A gegen B, Schritt 3: Tabellen. Ohne Netz und Schlüssel.
 *
 * pnpm versuch:varianten:auswerten <datei> [--urteile <datei>]
 */
import { readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { main, openSplit } from './cli.ts'
import { evaluate, renderReport } from './evaluate.ts'
import { checkInput, isOldJudgeFile, readAnswers, readJudgements } from './format.ts'

await main(() => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { urteile: { type: 'string' } },
  })
  const [path] = positionals
  if (!path || positionals.length > 1) throw new Error('Aufruf: … <Antwortdatei> [--urteile …]')
  const log = readAnswers(path)
  const split = openSplit(log.meta.split)
  checkInput(log.meta, split)

  const prefix = `${basename(path).replace(/\.jsonl$/, '')}.urteile-`
  const all = readdirSync(dirname(path)).filter((f) => f.startsWith(prefix) && f.endsWith('.jsonl'))
  // Alte Urteile stehen neben neuen und dürfen die Auswahl nicht stören. Mit --urteile scheitern sie.
  const old = all.filter((f) => isOldJudgeFile(join(dirname(path), f)))
  const found = all.filter((f) => !old.includes(f))
  if (values.urteile === undefined && old.length > 0) {
    console.error(
      `Übergangen, weil von einer älteren Fassung des Richters: ${old.join(', ')}. Neu bewerten mit pnpm versuch:varianten:bewerten.`,
    )
  }
  if (values.urteile === undefined && found.length > 1) {
    throw new Error(`Mehrere Urteilsdateien, eine mit --urteile wählen: ${found.join(', ')}`)
  }
  const judgePath = values.urteile ?? (found[0] && join(dirname(path), found[0]))
  const judge = judgePath ? readJudgements(judgePath) : null

  const { model, promptHash, gitSha, topK, startedAt, split: part = 'dev' } = log.meta
  console.log(`# Messung der Varianten\n
Antwortmodell ${model}, Prompt ${promptHash.slice(0, 8)}, TOP_K ${topK}, Code ${gitSha.replace(/^(.{7})[0-9a-f]+/, '$1')}, Start ${startedAt}, Fälle ${part}
${judge ? `Richter ${judge.meta.judge}, Prompt ${judge.meta.promptHash.slice(0, 8)}\n` : ''}`)
  console.log(renderReport(evaluate(split, log, judge)))
})
