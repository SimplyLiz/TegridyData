/**
 * Auswahl der Validierungsstichprobe. Sie liest nur die Antworten und die Fallnummern der Kalibrierung,
 * keine Urteile. Getrennt wird nach Fällen: Kein Fall der Kalibrierung kommt in der Validierung vor.
 *
 * node experiments/variants/pruefung/auswahl.ts <Antwortdatei> <ausgefüllte Kalibrierung>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { type AnswerRow, hashOf, readAnswers, rowKey } from '../format.ts'

const SEED = 'validierung-1'

/** Je übrigem Fall und Variante ein Lauf, gewählt und geordnet über einen festen Hash. */
export function chooseValidation(answers: AnswerRow[], calibration: Set<string>): AnswerRow[] {
  const order = (row: AnswerRow) => hashOf([SEED, rowKey(row)])
  const sorted = answers
    .filter((a) => a.error === null && !calibration.has(a.caseId))
    .sort((a, b) => (order(a) < order(b) ? -1 : 1))
  const seen = new Set<string>()
  return sorted.filter(({ caseId, variant }) => {
    const key = `${caseId}/${variant}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Fälle aus den Überschriften „## 3. fall-id (kategorie)“. */
export function sampleCases(markdown: string): string[] {
  return [...markdown.matchAll(/^## \d+\. (\S+) \(/gm)].map((m) => m[1] as string)
}

if (import.meta.main) {
  const [answersPath, calibrationPath] = process.argv.slice(2)
  if (!answersPath || !calibrationPath) throw new Error('Aufruf: … <Antworten> <Kalibrierung>')
  const calibration = new Set(sampleCases(readFileSync(calibrationPath, 'utf8')))
  const chosen = chooseValidation(readAnswers(answersPath).rows, calibration)
  const target = answersPath.replace(/\.jsonl$/, '.validierung.auswahl.json')
  const body = { seed: SEED, kalibrierung: [...calibration].sort(), auswahl: chosen.map(rowKey) }
  writeFileSync(target, `${JSON.stringify(body, null, 2)}\n`, { flag: 'wx' })
  console.log(`${calibration.size} Fälle Kalibrierung, ${chosen.length} Antworten Validierung`)
}
