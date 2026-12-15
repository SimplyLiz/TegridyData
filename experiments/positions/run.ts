/**
 * Versuch 1: In welcher Einheit zählt die API Zeichenpositionen?
 *
 * Trockenlauf, ohne Schlüssel und Netzwerk: pnpm versuch:positionen --trocken
 * Echt, kostet Geld: keymaster exec ANTHROPIC_API_KEY --reason "…" -- pnpm versuch:positionen --echt
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import Anthropic from '@anthropic-ai/sdk'
import { runExperiment } from './experiment.ts'
import { fakeFetch } from './fake-api.ts'

const { values } = parseArgs({
  options: { trocken: { type: 'boolean' }, echt: { type: 'boolean' } },
})
if (Boolean(values.trocken) === Boolean(values.echt)) {
  console.error('Genau eins angeben: --trocken (kostenlos) oder --echt (kostet Geld).')
  process.exit(2)
}

const client = values.echt
  ? new Anthropic({ maxRetries: 1 })
  : new Anthropic({ apiKey: 'trocken', authToken: null, fetch: fakeFetch('utf16') })

const report = await runExperiment(client, console.log)
console.log(`\nPasst zu allen Zitaten: ${report.units.join(', ') || 'keine Einheit'}`)

if (values.echt) {
  const dir = new URL('./results/', import.meta.url)
  await mkdir(dir, { recursive: true })
  const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Kosten: ${report.usd.toFixed(4)} $ · ${file.pathname}`)
} else {
  console.log('TROCKENLAUF: simulierte API, kein Ergebnis über die echte Zählweise.')
}

if (report.incomplete) {
  console.error('Mindestens ein Fall lieferte kein Zitat oder endete vorzeitig.')
  process.exitCode = 1
}
