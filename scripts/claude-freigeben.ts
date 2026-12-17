/**
 * Gibt Geld für genau einen Usecase frei: `pnpm claude:freigeben wissen 0.10`. Ersetzt den Rest der
 * vorigen Freigabe, 0 nimmt sie zurück. Nur der Betreiber entscheidet das, kein Skript ruft es auf.
 */
import { Budget, budgetPath, USE_CASES, usd } from '../src/admin/budget.ts'

const [name, amount] = process.argv.slice(2)
const useCase = USE_CASES.find((known) => known === name)
const value = Number(amount)
if (!useCase || !amount || !Number.isFinite(value)) {
  console.error(`Aufruf: pnpm claude:freigeben <${USE_CASES.join('|')}> <Dollar>`)
  process.exit(1)
}
const budget = new Budget({ path: budgetPath(), run: '' })
try {
  budget.release(useCase, value)
  console.log(
    `${useCase}: ${usd(value)} freigegeben. Insgesamt verbraucht ${usd(budget.spentUsd())} von ${usd(budget.limitUsd)}`,
  )
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
budget.close()
