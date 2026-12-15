/**
 * Versuch 1: In welcher Einheit zählt die API Zeichenpositionen?
 * Kostet Geld. Aufruf: keymaster exec ANTHROPIC_API_KEY --reason "…" -- pnpm versuch:positionen
 */
import { mkdir, writeFile } from 'node:fs/promises'
import Anthropic from '@anthropic-ai/sdk'
import { isExactQuote } from '../../src/citations/verify.ts'
import { type Analysis, analyze, consistentUnits } from './analyze.ts'
import { CASES } from './cases.ts'

const MODEL = 'claude-opus-5-5'
const MAX_TOKENS = 4000
const USD_PER_INPUT_TOKEN = 4 / 1e6
const USD_PER_OUTPUT_TOKEN = 20 / 1e6

const client = new Anthropic({ maxRetries: 1 })
const analyses: Analysis[] = []
const results = []
let usd = 0
let incomplete = false

for (const { id, text, question } of CASES) {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    output_config: { effort: 'low' },
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: { type: 'text', media_type: 'text/plain', data: text },
            title: id,
            citations: { enabled: true },
          },
          { type: 'text', text: `${question} Antworte in einem Satz und belege ihn.` },
        ],
      },
    ],
  })
  usd +=
    response.usage.input_tokens * USD_PER_INPUT_TOKEN +
    response.usage.output_tokens * USD_PER_OUTPUT_TOKEN

  const citations = response.content
    .flatMap((block) => (block.type === 'text' ? (block.citations ?? []) : []))
    .filter((citation) => citation.type === 'char_location')
    .map((c) => {
      const analysis = analyze(text, c.start_char_index, c.end_char_index, c.cited_text)
      analyses.push(analysis)
      return {
        start: c.start_char_index,
        end: c.end_char_index,
        cited: c.cited_text,
        sliceOk: isExactQuote(
          text,
          { start: c.start_char_index, end: c.end_char_index },
          c.cited_text,
        ),
        ...analysis,
      }
    })

  if (response.stop_reason !== 'end_turn' || citations.length === 0) incomplete = true
  results.push({ id, stopReason: response.stop_reason, usage: response.usage, citations })
  console.log(`\n${id} (${response.stop_reason}, ${citations.length} Zitate)`)
  for (const c of citations) {
    console.log(`  [${c.start}, ${c.end}) slice=${c.sliceOk} passt=${c.matches.join(',') || '-'}`)
    console.log(`  ${JSON.stringify(c.cited)}`)
  }
}

const units = consistentUnits(analyses)
const dir = new URL('./results/', import.meta.url)
await mkdir(dir, { recursive: true })
const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
await writeFile(
  file,
  `${JSON.stringify({ model: MODEL, units, incomplete, usd, results }, null, 2)}\n`,
)

console.log(`\nPasst zu allen Zitaten: ${units.join(', ') || 'keine Einheit'}`)
console.log(`Kosten: ${usd.toFixed(4)} $ · ${file.pathname}`)
if (incomplete) {
  console.error('Mindestens ein Fall lieferte kein Zitat oder endete vorzeitig.')
  process.exitCode = 1
}
