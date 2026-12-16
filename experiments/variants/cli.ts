import { loadSplit, type Split, type SplitName } from '../../evals/load.ts'
import { describeError } from './format.ts'

/** Der Holdout nur auf ausdrückliche Angabe, siehe docs/evaluation/PROTOCOL.md. */
export function openSplit(name: SplitName = 'dev'): Split {
  const split = loadSplit(name)
  if (split.errors.length > 0) throw new Error(split.errors.join('\n'))
  return split
}

export const devSplit = () => openSplit('dev')

/** Strg+C beendet geordnet: Die laufende Anfrage bricht ab, Aufräumen läuft noch. */
export async function main(work: (signal: AbortSignal) => Promise<void> | void): Promise<void> {
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())
  try {
    await work(stop.signal)
  } catch (error) {
    console.error(describeError(error))
    process.exitCode = 1
  }
  if (stop.signal.aborted) process.exitCode = 130
}
