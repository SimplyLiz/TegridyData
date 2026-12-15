import { loadSplit } from './load.ts'
import { TARGETS, validateSplit } from './validate.ts'

const name = process.argv[2]
if (name !== 'dev' && name !== 'holdout') {
  console.error('Aufruf: node evals/check.ts dev|holdout')
  process.exit(2)
}
const split = loadSplit(name)
const errors = validateSplit(split, TARGETS[name])
for (const error of errors) console.error(error)
const cases = split.families.reduce((sum, family) => sum + family.cases.length, 0)
console.log(`${name}: ${cases} Fälle, ${split.documents.size} Dokumente, ${errors.length} Fehler`)
process.exitCode = errors.length > 0 ? 1 : 0
