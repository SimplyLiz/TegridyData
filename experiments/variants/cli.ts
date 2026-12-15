import { loadSplit, type Split } from '../../evals/load.ts'
import { describeError } from './format.ts'

/** Nur Entwicklungsfälle. */
export function devSplit(): Split {
  const split = loadSplit('dev')
  if (split.errors.length > 0) throw new Error(split.errors.join('\n'))
  return split
}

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
