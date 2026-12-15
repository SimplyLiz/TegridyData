import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { extractClaims, findConditions } from '../../src/claims/extract.ts'
import {
  NO_TOKENS,
  type StructuredModel,
  StructuredModelError,
} from '../../src/model/structured.ts'
import type { TokenCounts } from '../../src/shared/admin.ts'
import { appendLine, cutUnfinishedLine, describeError } from '../variants/format.ts'
import { type InputDocument, type Meta, passageKey, type Row, readLog } from './format.ts'

const CALL_MS = 300_000

export function gitSha(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
  const changed = git('status', '--porcelain', '--untracked-files=no') !== ''
  return git('rev-parse', 'HEAD') + (changed ? '-geändert' : '')
}

/** Legt die Datei an oder prüft, dass sie zum selben Versuch gehört. Gibt die fertigen Zeilen zurück. */
export function openRun(path: string, meta: Meta, resume: boolean): Map<string, Row> {
  if (!resume) {
    writeFileSync(path, `${JSON.stringify(meta)}\n`, { flag: 'wx' })
    return new Map()
  }
  const log = readLog(path)
  const same = {
    model: 'Modell',
    extractVersion: 'Prompts oder Schemas',
    inputHash: 'Dokumente oder Zerlegung',
  } as const
  for (const [key, name] of Object.entries(same) as [keyof typeof same, string][]) {
    if (log.meta[key] !== meta[key]) {
      throw new Error(`Fortsetzen nicht möglich, ${name} anders: ${log.meta[key]} → ${meta[key]}`)
    }
  }
  cutUnfinishedLine(path)
  appendLine(path, { type: 'fortsetzung', gitSha: meta.gitSha, startedAt: meta.startedAt })
  return new Map([...log.rows].filter(([, row]) => row.error === null))
}

/** Wirft nie: Ein Fehler steht mit Grund und Verbrauch im Ergebnis. */
export async function measure<T extends { usage: TokenCounts }>(
  signal: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs = CALL_MS,
): Promise<{ value: T | null; error: string | null; usage: TokenCounts; ms: number }> {
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  try {
    const value = await work(AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]))
    return { value, error: null, usage: value.usage, ms: elapsed() }
  } catch (error) {
    const usage = error instanceof StructuredModelError ? error.usage : { ...NO_TOKENS }
    return { value: null, error: describeError(error), usage, ms: elapsed() }
  }
}

/** Nacheinander, weil LisaPC einen Slot hat. */
export async function runExtraction(deps: {
  documents: InputDocument[]
  model: StructuredModel
  /** Fertige Zeilen nach Schlüssel. */
  done: Map<string, Row>
  write: (row: Row) => void
  signal: AbortSignal
}): Promise<void> {
  const { model, done, write, signal } = deps
  for (const document of deps.documents) {
    const { path, passages } = document
    let found = done.get(path)
    if (!found) {
      const { value, ...result } = await measure(signal, (s) =>
        findConditions(model, document, passages, s),
      )
      // Von Hand abgebrochen ist kein Ergebnis, `--weiter` holt es nach.
      if (signal.aborted) return
      found = {
        type: 'bedingungen',
        document: path,
        conditions: value?.conditions ?? [],
        discarded: value?.discarded ?? [],
        ...result,
      }
      write(found)
    }
    // Ohne Bedingungen entstünden andere Aussagen als beim Fortsetzen.
    if (found.type !== 'bedingungen' || found.error !== null) continue
    for (const passage of passages) {
      if (done.has(passageKey(path, passage))) continue
      const { conditions } = found
      const { value, ...result } = await measure(signal, (s) =>
        extractClaims(model, document, passage, conditions, s),
      )
      if (signal.aborted) return
      write({
        type: 'passage',
        document: path,
        start: passage.start,
        end: passage.end,
        claims: value?.claims ?? [],
        discarded: value?.discarded ?? [],
        ...result,
      })
    }
  }
}
