/**
 * Misst einen Richter an festen Referenzurteilen. Ohne Netz.
 *
 * node experiments/variants/pruefung/referenz.ts <Referenz> <Urteilsdatei> [--einzeln]
 */
import { readFileSync } from 'node:fs'
import { devSplit } from '../cli.ts'
import { allCases, isCorrect, readJudgements, rowKey } from '../format.ts'

interface Reference {
  antworten: Record<string, { richtig: boolean | null; teil?: string; grund?: string }>
}

const [referencePath, judgePath, flag] = process.argv.slice(2)
if (!referencePath || !judgePath) throw new Error('Aufruf: … <Referenz> <Urteile> [--einzeln]')
const { antworten } = JSON.parse(readFileSync(referencePath, 'utf8')) as Reference
const cases = new Map(allCases(devSplit()).map((c) => [c.id, c]))
const word = (v: boolean | null) => (v === null ? 'offen' : v ? 'richtig' : 'falsch')
const counts = new Map<string, number>()
for (const row of readJudgements(judgePath).rows) {
  const reference = antworten[rowKey(row)]
  const c = cases.get(row.caseId)
  if (!reference || !c) continue
  const verdict = isCorrect(row, c.expected.status)
  const cell = `Referenz ${word(reference.richtig)} / Richter ${word(verdict)}`
  counts.set(cell, (counts.get(cell) ?? 0) + 1)
  if (flag !== '--einzeln' || verdict === reference.richtig) continue
  const { status, missing, wrong, limits, conclusion } = row
  console.log(`\n${rowKey(row)}: ${cell}. ${reference.grund ?? ''}`)
  console.log(JSON.stringify({ status, missing, wrong, limits, conclusion }))
}
console.log(
  [...counts]
    .sort()
    .map(([k, n]) => `${k}: ${n}`)
    .join('\n'),
)
