/** Was Claude bisher gekostet hat, je Lauf und insgesamt. `--lauf NAME` zeigt jeden Aufruf. */
import { parseArgs } from 'node:util'
import { Budget, budgetPath, USE_CASES, usd } from '../src/admin/budget.ts'

const { values } = parseArgs({ options: { lauf: { type: 'string' } } })
const budget = new Budget({ path: budgetPath(), run: values.lauf ?? '' })
if (values.lauf) {
  for (const call of budget.calls()) {
    const tokens = `ein ${call.inputTokens}, aus ${call.outputTokens}, Cache gelesen ${call.cacheReadTokens}, geschrieben ${call.cacheWriteTokens}`
    console.log(`${call.status}  ${call.purpose}  ${call.model}  ${tokens}  ${usd(call.costUsd)}`)
  }
} else {
  for (const { run, calls, costUsd } of budget.runs()) {
    console.log(`${run}  ${calls} Aufrufe  ${usd(costUsd)}`)
  }
}
for (const useCase of USE_CASES) {
  const release = budget.released(useCase)
  console.log(
    `Freigabe ${useCase}: ${release ? `${usd(release.spentUsd)} von ${usd(release.usd)} verbraucht` : 'keine'}`,
  )
}
console.log(`Insgesamt ${usd(budget.spentUsd())} von ${usd(budget.limitUsd)}`)
budget.close()
