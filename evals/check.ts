import { loadDiffSet } from './diff/load.ts'
import { validateDiffSet } from './diff/validate.ts'
import { loadSplit } from './load.ts'
import { TARGETS, validateSplit } from './validate.ts'

const name = process.argv[2]
if (name !== 'dev' && name !== 'holdout' && name !== 'diff') {
  console.error('Aufruf: node evals/check.ts dev|holdout|diff')
  process.exit(2)
}
const { errors, summary } = name === 'diff' ? checkDiff() : checkSplit(name)
for (const error of errors) console.error(error)
console.log(`${name}: ${summary}, ${errors.length} Fehler`)
process.exitCode = errors.length > 0 ? 1 : 0

function checkSplit(split: 'dev' | 'holdout') {
  const loaded = loadSplit(split)
  const cases = loaded.families.reduce((sum, family) => sum + family.cases.length, 0)
  return {
    errors: validateSplit(loaded, TARGETS[split]),
    summary: `${cases} Fälle, ${loaded.documents.size} Dokumente`,
  }
}

function checkDiff() {
  const set = loadDiffSet()
  return {
    errors: validateDiffSet(set),
    summary: `${set.pairs.length} Paare, ${set.documents.size} Dokumente`,
  }
}
