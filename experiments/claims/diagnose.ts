/**
 * Diagnose der Gegenprüfung: engere Definition von „löst ab“ und Thinking als Schalter, beide nur hier.
 * Sie liegen als Hülle um das Modell, `src/` kennt sie nicht.
 */
import {
  documentOf,
  HEAD_CHARS,
  type PassageRef,
  type RelateClaim,
  type RelateDocuments,
} from '../../src/claims/candidates.ts'
import { blocks } from '../../src/claims/extract.ts'
import { reconcileClaim } from '../../src/claims/relate.ts'
import type { StructuredModel, StructuredRequest } from '../../src/model/structured.ts'
import type { TokenCounts } from '../../src/shared/admin.ts'
import type { CheckCase } from './check-pairs.ts'
import type { CheckRow } from './check-runner.ts'
import { measure } from './runner.ts'

export const VARIANTS = ['V0', 'V1', 'V2'] as const
export type Variant = (typeof VARIANTS)[number]

const REPLACES_V0 =
  '- löst ab: eine Stelle sagt ausdrücklich, dass eine der beiden Aussagen oder ihre Regelung die andere oder deren Regelung ersetzt, ändert oder aufhebt. Das kann auch eine weitere Stelle festlegen. Belege den Satz, der das ausspricht.'

const REPLACES_V1 =
  '- löst ab: beide Aussagen beantworten dieselbe Sachfrage, und eine Stelle sagt ausdrücklich, dass die Antwort der einen die der anderen ersetzt, ändert oder aufhebt, sodass die abgelöste Antwort danach nicht mehr gilt. Das kann auch eine weitere Stelle festlegen. Dass ein Satz eine ganze Regelung ersetzt, reicht für Nebenaussagen wie Datum, Fristbeginn oder Gegenstand nicht. Belege den Satz, der das ausspricht.'

const SAME_V0 =
  'sameAttribute: true, wenn beide Aussagen dasselbe Merkmal desselben Gegenstands betreffen. Entscheide nach der Bedeutung, nicht nach den Namen: Dasselbe Merkmal heißt oft verschieden, mal allgemein, mal ausführlich, und derselbe Gegenstand kann anders benannt oder nur umschrieben sein. Verschiedene Werte, Bezugsgrößen, Geltungsbereiche oder Zeiträume sind kein Grund für false. Sagt eine Aussage, dass die Regelung der anderen ersetzt, geändert oder aufgehoben wird, gilt ebenfalls true. false nur, wenn die Aussagen sicher verschiedene Fragen beantworten, sodass beide Angaben ohnehin nebeneinander stehen. Im Zweifel true.'

/** Vor dem ersten Lauf festgelegt: docs/checks/2026-12-16-second-check-causes.md */
const SAME_V2 =
  'sameAttribute: true, wenn beide Aussagen dieselbe Sachfrage zum selben Gegenstand beantworten. Entscheide das unabhängig davon, ob eine Regelung die andere ersetzt, ändert oder aufhebt: Eine Ablösung macht verschiedene Fragen nicht zur selben. Entscheide nach der Bedeutung, nicht nach den Namen: Dasselbe Merkmal heißt oft verschieden, mal allgemein, mal ausführlich, und derselbe Gegenstand kann anders benannt oder nur umschrieben sein. Was eine Kennung bezeichnet, kann eine weitere Stelle klären. Verschiedene Werte, Bezugsgrößen, Geltungsbereiche oder Zeiträume sind kein Grund für false. false nur, wenn die Aussagen sicher verschiedene Fragen beantworten, sodass beide Angaben ohnehin nebeneinander stehen. Im Zweifel true.'

/** Passt der Satz nicht mehr, wäre die Variante still dasselbe wie V0. */
function swap(system: string, from: string, to: string, name: string): string {
  if (system.split(from).length !== 2) {
    throw new Error(`Die Definition von „${name}“ steht nicht genau einmal im Prompt`)
  }
  return system.replace(from, () => to)
}

/** V1 tauscht die Definition von „löst ab“, V2 zusätzlich die von `sameAttribute`. */
export function promptOf(variant: Variant, system: string): string {
  if (variant === 'V0') return system
  const v1 = swap(system, REPLACES_V0, REPLACES_V1, 'löst ab')
  return variant === 'V1' ? v1 : swap(v1, SAME_V0, SAME_V2, 'sameAttribute')
}

export const withVariant = (model: StructuredModel, variant: Variant): StructuredModel => ({
  name: model.name,
  generate: (request, signal) =>
    model.generate({ ...request, system: promptOf(variant, request.system) }, signal),
})

/** Was der Server über eine Antwort hinaus verrät. Der Adapter der App liest es nicht. */
export interface Reply {
  finish: string | null
  reasoningChars: number
  contentChars: number
  /** Nur Claude: Modell laut Antwort, Arten der Blöcke, Verbrauch und Wortlaut des Urteils. */
  claude?: { status: number; model: string | null; blocks: string[]; usage: unknown; text: string }
}

/** Schaltet Thinking in der fertigen Anfrage ein und liest mit, was ankommt. */
export function thinkingFetch(
  thinking: boolean,
  seen: (reply: Reply) => void,
  doFetch: typeof fetch = fetch,
): typeof fetch {
  return async (url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    const sent = thinking ? { ...body, chat_template_kwargs: { enable_thinking: true } } : body
    const response = await doFetch(url, { ...init, body: JSON.stringify(sent) })
    const json = (await response
      .clone()
      .json()
      .catch(() => null)) as {
      choices?: {
        finish_reason?: string | null
        message?: { content?: string | null; reasoning_content?: string | null }
      }[]
    } | null
    const choice = json?.choices?.[0]
    seen({
      finish: choice?.finish_reason ?? null,
      reasoningChars: choice?.message?.reasoning_content?.length ?? 0,
      contentChars: choice?.message?.content?.length ?? 0,
    })
    return response
  }
}

/** Satz aus Anthropics Anleitung zu Sonnet 5.5 für Aufgaben mit JSON-Ausgabe. */
const THINK_FIRST = 'Think the problem through before you answer.'

/**
 * Schaltet Claude auf adaptives Thinking und liest den Strom mit. `max_tokens` bleibt, wie die App es
 * setzt, sonst passte die Reservierung im Budget nicht.
 */
export function claudeThinking(doFetch: typeof fetch): {
  fetch: typeof fetch
  wrap: (model: StructuredModel) => StructuredModel
  /** Erst vollständig, wenn `generate` fertig ist. */
  take: () => Reply[]
} {
  let replies: Reply[] = []
  let pending: Promise<void>[] = []
  const read = async (response: Response) => {
    const events = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)))
    const of = (type: string) => events.filter((e) => e.type === type)
    const text = of('content_block_delta')
      .map((e) => e.delta.text ?? '')
      .join('')
    const end = of('message_delta').at(-1)
    replies.push({
      finish: end?.delta.stop_reason ?? null,
      reasoningChars: 0,
      contentChars: text.length,
      claude: {
        status: response.status,
        model: of('message_start')[0]?.message.model ?? null,
        blocks: of('content_block_start').map((e) => e.content_block.type),
        usage: end?.usage ?? null,
        text,
      },
    })
  }
  return {
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body))
      const sent = {
        ...body,
        thinking: { type: 'adaptive' },
        output_config: { ...body.output_config, effort: 'high' },
      }
      const response = await doFetch(url, { ...init, body: JSON.stringify(sent) })
      // Ein abgebrochener Strom fällt schon im Adapter auf.
      pending.push(read(response.clone()).catch(() => {}))
      return response
    },
    wrap: (model) => ({
      name: model.name,
      async generate(request, signal) {
        try {
          const system = `${request.system}\n\n${THINK_FIRST}`
          return await model.generate({ ...request, system }, signal)
        } finally {
          await Promise.all(pending)
          pending = []
        }
      },
    }),
    take() {
      const taken = replies
      replies = []
      return taken
    },
  }
}

/** Eine Zeile der Gegenprüfung samt Bedingung. */
export interface DiagnosisRow extends CheckRow {
  variant: Variant
  thinking: boolean
  repetition: number
  replies: Reply[]
}

type Condition = Pick<DiagnosisRow, 'model' | 'variant' | 'thinking'>
export const conditionOf = ({ model, variant, thinking }: Condition): string =>
  `${model} ${variant}${thinking ? ' mit Thinking' : ''}`

export const rowKey = (row: Condition & { pairId: string; repetition: number }): string =>
  `${conditionOf(row)}|${row.pairId}|${row.repetition}`

const isConflict = (kind: string | null) =>
  kind === 'widerspricht' || kind === 'löst ab' || kind === 'unklar'

export interface Counts {
  /** Scheinkonflikte, davon als Ablösung. */
  falseConflicts: number
  falseReplacements: number
  /** Erwarteter Konflikt, aber keiner gefunden. */
  lostConflicts: number
  /** Erwartete Ablösung, gefunden ist etwas anderes, auch ein offener Konflikt. */
  lostReplacements: number
  wrongDirection: number
}

/** Zählt Läufe, nicht Paare. Gescheiterte stehen getrennt, `strittig` zählt nicht mit. */
export function count(rows: readonly CheckRow[], stage: 'beforeRules' | 'result'): Counts {
  const valid = rows.filter((r) => r.error === null && r.expected !== 'strittig')
  const real = valid.filter((r) => isConflict(r.expected))
  const others = valid.filter((r) => !isConflict(r.expected))
  const replacements = real.filter((r) => r.expected === 'löst ab')
  const winner = stage === 'result' ? 'rightWinner' : 'rightWinnerBeforeRules'
  return {
    falseConflicts: others.filter((r) => isConflict(r[stage])).length,
    falseReplacements: others.filter((r) => r[stage] === 'löst ab').length,
    lostConflicts: real.filter((r) => !isConflict(r[stage])).length,
    lostReplacements: replacements.filter((r) => r[stage] !== 'löst ab').length,
    wrongDirection: replacements.filter((r) => r[winner] === false).length,
  }
}

const verdictOf = (r: CheckRow) =>
  r.error !== null
    ? 'gescheitert'
    : `${r.result}${r.rightWinner === false ? ' (falsche Seite)' : ''}`

/** Alle Ergebnisse eines Paars in einer Bedingung, häufigstes zuerst: „löst ab ×2, vereinbar“. */
export function outcome(rows: readonly CheckRow[]): string {
  return [...Map.groupBy(rows, verdictOf)]
    .sort(([x, a], [y, b]) => b.length - a.length || (x < y ? -1 : 1))
    .map(([kind, all]) => (all.length > 1 ? `${kind} ×${all.length}` : kind))
    .join(', ')
}

/** Paare, deren Wiederholungen sich unterscheiden. */
export const unstable = (rows: readonly CheckRow[]): string[] =>
  [...Map.groupBy(rows, (r) => r.pairId)]
    .filter(([, all]) => new Set(all.map(verdictOf)).size > 1)
    .map(([id]) => id)

/** Ein Aufruf der Einordnung: eine Aussage gegen ihre Kandidaten von damals. */
export interface ClassifyCase {
  id: string
  claim: RelateClaim
  /** Höchstens zehn, sonst wählt `selectCandidates` aus. */
  candidates: RelateClaim[]
  /** Die Kandidaten, um die es geht. */
  targets: { pairId: string; claimId: string; expected: 'Konflikt' | 'ohne Bezug' }[]
  documents: RelateDocuments
  /** Passage, die die Kennung erklärt. */
  register: PassageRef
}

export interface ClassifyRow {
  type: 'einordnung'
  model: string
  caseId: string
  withRegister: boolean
  repetition: number
  targets: { pairId: string; expected: string; kind: string | null; question: string | null }[]
  /** Weitere Kandidaten, die das Modell nicht als „ohne Bezug“ einordnet. */
  others: { claimId: string; kind: string }[]
  error: string | null
  usage: TokenCounts
  ms: number
  replies: Reply[]
}

/** Hängt die Stelle so an, wie `placeBlock` in relate.ts sie schreibt. */
export function appendPlace(user: string, documents: RelateDocuments, ref: PassageRef): string {
  const { title, date, text, passages } = documentOf(documents, ref)
  const passage = passages.find((p) => p.start === ref.passageStart)
  if (!passage) throw new Error('Registerpassage fehlt')
  const head = text.slice(0, Math.min(HEAD_CHARS, passage.start))
  const number = (user.match(/^### Stelle \d+ /gm) ?? []).length + 1
  const lines = [
    `Titel: ${title}`,
    `Dokumentdatum: ${date ?? 'unbekannt'}`,
    ...(head ? [`Dokumentanfang:\n${head}`] : []),
    `Überschriften: ${passage.headings.join(' > ') || 'keine'}`,
    `Text:\n${text.slice(passage.start, passage.end)}`,
  ]
  return `${user}\n\n${blocks([[`Stelle ${number}`, lines.join('\n')]])}`
}

interface ClassifyReply {
  unrelated: number[]
  results: { candidate: number; kind: string; question: string | null }[]
}

/** Nur die Einordnung: Nach der ersten Antwort ist Schluss, die Gegenprüfung läuft nicht. */
export async function classify(
  model: StructuredModel,
  c: ClassifyCase,
  withRegister: boolean,
  signal: AbortSignal,
  timeoutMs?: number,
): Promise<Omit<ClassifyRow, 'repetition' | 'replies'>> {
  const order = new Map<number, string>()
  const { value, error, usage, ms } = await measure(
    signal,
    async (s) => {
      let found: { value: ClassifyReply; usage: TokenCounts } | undefined
      const stop = new Error('nur die Einordnung')
      const once: StructuredModel = {
        name: model.name,
        async generate<T>(request: StructuredRequest<T>, inner: AbortSignal) {
          const user = withRegister
            ? appendPlace(request.user, c.documents, c.register)
            : request.user
          for (const [number, claim] of candidateOrder(user, c.candidates)) {
            order.set(number, claim.id)
          }
          const result = await model.generate({ ...request, user }, inner)
          found = { value: result.value as ClassifyReply, usage: result.usage }
          throw stop
        },
      }
      const { claim, candidates, documents } = c
      const input = { claim, stock: candidates, documents, relations: [] }
      await reconcileClaim(once, input, s).catch((cause) => {
        if (cause !== stop) throw cause
      })
      if (!found) throw new Error(`${c.id}: keine Einordnung`)
      return found
    },
    timeoutMs,
  )
  // Wie `withoutRelation` in relate.ts: Ist ein Kandidat zugleich eingeordnet, gilt die Einordnung.
  const kinds = new Map(
    (value?.value.unrelated ?? []).map((n) => [
      order.get(n),
      { kind: 'ohne Bezug', question: null as string | null },
    ]),
  )
  for (const { candidate, kind, question } of value?.value.results ?? []) {
    if (kind !== 'ohne Bezug' && kind !== 'unrelated')
      kinds.set(order.get(candidate), { kind, question })
    else if (!kinds.has(order.get(candidate)))
      kinds.set(order.get(candidate), { kind: 'ohne Bezug', question: null })
  }
  const targetIds = new Set(c.targets.map((t) => t.claimId))
  return {
    type: 'einordnung',
    model: model.name,
    caseId: c.id,
    withRegister,
    targets: c.targets.map(({ pairId, claimId, expected }) => ({
      pairId,
      expected,
      kind: kinds.get(claimId)?.kind ?? null,
      question: kinds.get(claimId)?.question ?? null,
    })),
    others: [...kinds].flatMap(([claimId, { kind }]) =>
      claimId && !targetIds.has(claimId) && kind !== 'ohne Bezug' ? [{ claimId, kind }] : [],
    ),
    error,
    usage,
    ms,
  }
}

/** Nummer → Aussage, gelesen aus der Eingabe: Die Reihenfolge bestimmt `selectCandidates`. */
function candidateOrder(user: string, candidates: readonly RelateClaim[]): [number, RelateClaim][] {
  const left = [...candidates]
  return [...user.matchAll(/^Kandidat (\d+): (\{.*\})$/gm)].map(([, number, json]) => {
    const line = JSON.parse(json ?? '') as Record<string, unknown>
    const at = left.findIndex(
      (c) =>
        c.subject === line.Gegenstand &&
        c.attribute === line.Merkmal &&
        c.value === line.Wert &&
        c.scope === line.Geltungsbereich,
    )
    const [claim] = at < 0 ? [] : left.splice(at, 1)
    if (!claim) throw new Error(`Kandidat ${number} nicht erkannt`)
    return [Number(number), claim]
  })
}

/** Die 17 gespeicherten Konfliktpaare, ohne die Paare aus evals/. */
export const isStored = (pair: CheckCase): boolean => pair.origin !== 'gelabelt'
