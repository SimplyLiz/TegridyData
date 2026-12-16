import { checkPair } from '../../src/claims/relate.ts'
import type { RelationKind, Supported } from '../../src/claims/state.ts'
import {
  addTokens,
  jsonSchemaOf,
  NO_TOKENS,
  type StructuredModel,
  type StructuredRequest,
} from '../../src/model/structured.ts'
import type { TokenCounts } from '../../src/shared/admin.ts'
import type { CheckCase, ExpectedKind } from './check-pairs.ts'
import { measure } from './runner.ts'

/** Eine Zeile der Ergebnisdatei. */
export interface CheckRow {
  type: 'gegenpruefung'
  model: string
  pairId: string
  origin: CheckCase['origin']
  expected: ExpectedKind
  /** Wie in der App: Ohne gestützte Seiten `ohne Bezug`. null heißt gescheitert. */
  result: RelationKind | null
  /** Dasselbe vor den Regeln gegen Scheinkonflikte. */
  beforeRules: RelationKind | null
  /** Bei einer erwarteten und gefundenen Ablösung: Gilt die richtige Seite? Sonst null. */
  rightWinner: boolean | null
  /** Dasselbe vor den Regeln. */
  rightWinnerBeforeRules: boolean | null
  sameAttribute: boolean | null
  supported: Supported[]
  question: string | null
  error: string | null
  usage: TokenCounts
  ms: number
}

/** Die Anfrage, wie sie ein Modell bekäme. Ruft keines auf. */
export async function requestOf(pair: CheckCase): Promise<StructuredRequest<unknown>> {
  let seen: StructuredRequest<unknown> | undefined
  const stop = new Error('nur die Eingabe')
  const probe: StructuredModel = {
    name: 'trocken',
    generate(request) {
      seen = request
      return Promise.reject(stop)
    },
  }
  const { signal } = new AbortController()
  await checkPair(probe, pair.documents, pair.claims, pair.refs, signal).catch((error) => {
    if (error !== stop) throw error
  })
  if (!seen) throw new Error(`${pair.id}: keine Anfrage`)
  return seen
}

/** Zeichen einer Anfrage ohne Rückfrage: Prompt, Eingabe und JSON-Schema. */
export const requestChars = ({ system, user, schema }: StructuredRequest<unknown>): number =>
  system.length + user.length + JSON.stringify(jsonSchemaOf(schema)).length

/** Nacheinander, jede Zeile sofort. Ein gescheitertes Paar steht mit Grund in der Datei. */
export async function runChecks(deps: {
  pairs: readonly CheckCase[]
  model: StructuredModel
  write: (row: CheckRow) => void
  signal: AbortSignal
  /** Mit Thinking dauert ein Aufruf länger als sonst erlaubt. */
  timeoutMs?: number | undefined
}): Promise<void> {
  const { pairs, model, write, signal, timeoutMs } = deps
  for (const { id, origin, expected, claims, documents, refs } of pairs) {
    if (signal.aborted) return
    const { value, error, usage, ms } = await measure(
      signal,
      (s) => checkPair(model, documents, claims, refs, s),
      timeoutMs,
    )
    // Von Hand abgebrochen ist kein Ergebnis.
    if (signal.aborted) return
    const relation = value?.relation ?? null
    const rightWinner = (found: typeof relation) =>
      found?.kind === 'löst ab' && expected.winner ? found.a === expected.winner : null
    write({
      type: 'gegenpruefung',
      model: model.name,
      pairId: id,
      origin,
      expected: expected.kind,
      result: value && (relation?.kind ?? 'ohne Bezug'),
      beforeRules: value && (value.beforeRules?.kind ?? 'ohne Bezug'),
      rightWinner: rightWinner(relation),
      rightWinnerBeforeRules: rightWinner(value?.beforeRules ?? null),
      sameAttribute: value?.sameAttribute ?? null,
      supported: value?.supported ?? [],
      question: relation?.question ?? null,
      error,
      usage,
      ms,
    })
  }
}

/** Was in der App als Konflikt auftaucht, offen oder geklärt. */
const isConflict = (kind: string | null) =>
  kind === 'widerspricht' || kind === 'löst ab' || kind === 'unklar'

export interface CheckSummary {
  model: string
  /** Echte Konflikte: `kept` blieb irgendein Konflikt, `exact` zusätzlich Art und geltende Seite. */
  real: { total: number; kept: number; exact: number; hiddenByRules: string[] }
  /** Scheinkonflikte: `removed` insgesamt, `byRules` davon erst durch die Regeln. */
  false: { total: number; removed: number; byRules: number }
  failed: string[]
  usage: TokenCounts
}

/** Gescheiterte Paare zählen bei `total` mit. `strittig` zählt nirgends, nur beim Verbrauch. */
export function summarize(rows: readonly CheckRow[]): CheckSummary[] {
  return [...Map.groupBy(rows, (row) => row.model)].map(([model, all]) => {
    const real = all.filter((r) => isConflict(r.expected))
    const others = all.filter((r) => r.expected !== 'strittig' && !isConflict(r.expected))
    const removed = others.filter((r) => r.result !== null && !isConflict(r.result))
    const hidden = real.filter((r) => isConflict(r.beforeRules) && !isConflict(r.result))
    return {
      model,
      real: {
        total: real.length,
        kept: real.filter((r) => isConflict(r.result)).length,
        exact: real.filter((r) => r.result === r.expected && r.rightWinner !== false).length,
        hiddenByRules: hidden.map((r) => r.pairId),
      },
      false: {
        total: others.length,
        removed: removed.length,
        byRules: removed.filter((r) => isConflict(r.beforeRules)).length,
      },
      failed: all.filter((r) => r.error !== null).map((r) => r.pairId),
      usage: all.map((r) => r.usage).reduce(addTokens, NO_TOKENS),
    }
  })
}

export function renderSummary({ model, real, false: wrong, failed, usage }: CheckSummary): string {
  const cached = usage.cacheReadTokens + usage.cacheWriteTokens
  return [
    `## ${model}`,
    `- Echte Konflikte behalten: ${real.kept} von ${real.total}, davon genau wie erwartet: ${real.exact}`,
    `- Scheinkonflikte entfernt: ${wrong.removed} von ${wrong.total}, davon durch die Regeln: ${wrong.byRules}`,
    `- Echte Konflikte, die erst die Regeln verdeckten: ${real.hiddenByRules.join(', ') || 'keine'}`,
    `- Gescheitert: ${failed.join(', ') || 'keine'}`,
    `- Aufrufe: ${usage.calls}, Tokens: ${usage.inputTokens} ein, ${usage.outputTokens} aus, ` +
      `${cached} über den Cache (${usage.cacheReadTokens} gelesen, ${usage.cacheWriteTokens} geschrieben)`,
  ].join('\n')
}
