/** Einziger Weg zur Claude-API: reserviert, sendet, zählt. Vertrag: docs/architecture/claude.md */
import Anthropic from '@anthropic-ai/sdk'
import { type Budget, type UseCase, usd } from '../admin/budget.ts'
import type { UsageRecorder } from '../admin/usage.ts'
import type { Log } from '../log.ts'
import type { TokenCounts, UsagePurpose } from '../shared/admin.ts'
import { NO_TOKENS } from './structured.ts'

/** Denken aus, je Modell anders: Sonnet lehnt `disabled` ab. An geht es nur mit `think`. */
const THINKING = {
  'claude-haiku-5-5': { type: 'disabled' },
  'claude-sonnet-5-5': { type: 'between_tools' },
} as const satisfies Record<string, Anthropic.ThinkingConfigParam>

/** Gemessen nur mit Sonnet: docs/checks/2026-12-16-second-check-causes.md */
const THINKING_MODEL: ClaudeModelName = 'claude-sonnet-5-5'
/** Empfiehlt Anthropic für Sonnet bei JSON-Ausgabe, sonst überspringt es das Denken öfter. */
const THINK_FIRST = 'Think the problem through before you answer.'

export type ClaudeModelName = keyof typeof THINKING
export const CLAUDE_MODELS = Object.keys(THINKING) as ClaudeModelName[]
export const isClaudeModel = (name: string): name is ClaudeModelName =>
  Object.hasOwn(THINKING, name)

export interface ClaudeOptions {
  model: ClaudeModelName
  /** Vor jedem Aufruf gelesen: Der Schlüssel lässt sich im Betrieb austauschen. */
  apiKey: () => string | null
  budget: Budget
  useCase: UseCase
  recordUsage?: UsageRecorder
  log?: Log
  fetch?: typeof fetch
}

export interface ClaudeRequest {
  purpose: UsagePurpose
  system: string | Anthropic.TextBlockParam[]
  messages: Anthropic.MessageParam[]
  maxTokens: number
  format?: Anthropic.JSONOutputFormat
  /** Denken zählt zu `maxTokens`. Ohne Wirkung bei Haiku. */
  think?: boolean
}

export interface ClaudeEnd {
  stopReason: Anthropic.StopReason | null
  usage: TokenCounts
}

/** Am Ende desselben Textblocks, so wurde es gemessen. */
function withThinkFirst(system: ClaudeRequest['system']): ClaudeRequest['system'] {
  const extended = (text: string) => `${text}\n\n${THINK_FIRST}`
  if (typeof system === 'string') return extended(system)
  return system.map((block, i) =>
    i === system.length - 1 ? { ...block, text: extended(block.text) } : block,
  )
}

/** Nicht aus der Umgebung: `ANTHROPIC_BASE_URL` lenkte Schlüssel und Dokumente sonst um. */
const BASE_URL = 'https://api.anthropic.com'
const RETRIES = 2
const TIMEOUT_MS = 120_000
/** Die API ergänzt bei strukturierter Ausgabe einen eigenen Hinweis, dessen Länge sie nicht nennt. */
const HIDDEN_TOKENS = 2000

/** Trägt den Verbrauch eines gescheiterten Aufrufs. Die Meldung nennt keine Inhalte. */
export class ClaudeError extends Error {
  override name = 'ClaudeError'
  readonly usage: TokenCounts

  constructor(message: string, usage: TokenCounts, options?: ErrorOptions) {
    super(message, options)
    this.usage = usage
  }
}

/**
 * Liefert den Text in Stücken, zuletzt Grund des Endes und Verbrauch. Wirft `BudgetError`, bevor
 * etwas hinausgeht, sonst `ClaudeError`.
 */
export async function* streamClaude(
  options: ClaudeOptions,
  request: ClaudeRequest,
  signal: AbortSignal,
): AsyncGenerator<string, ClaudeEnd> {
  const { model, budget, log } = options
  const { purpose, maxTokens } = request
  const apiKey = options.apiKey()
  if (!apiKey) throw new ClaudeError(`${model}: kein lesbarer Anthropic-Schlüssel`, NO_TOKENS)
  const think = request.think === true && model === THINKING_MODEL
  const body: Anthropic.MessageCreateParamsStreaming = {
    model,
    max_tokens: maxTokens,
    thinking: think ? { type: 'adaptive' } : THINKING[model],
    system: think ? withThinkFirst(request.system) : request.system,
    messages: request.messages,
    ...((request.format || think) && {
      output_config: {
        ...(request.format && { format: request.format }),
        ...(think && { effort: 'high' as const }),
      },
    }),
    stream: true,
  }
  signal.throwIfAborted()
  // Ein Token umfasst mindestens ein Byte. Am teuersten ist Input, der in den Cache geschrieben wird.
  const inputBound = Buffer.byteLength(JSON.stringify(body)) + HIDDEN_TOKENS
  const reservation = budget.reserve({
    useCase: options.useCase,
    purpose,
    model,
    worst: { ...NO_TOKENS, calls: 1, cacheWriteTokens: inputBound, outputTokens: maxTokens },
    attempts: RETRIES + 1,
  })

  let unanswered = 0
  let usage: TokenCounts | null = null
  let stopReason: Anthropic.StopReason | null = null
  let complete = false
  const doFetch = options.fetch ?? fetch
  const client = new Anthropic({
    apiKey,
    authToken: null,
    baseURL: BASE_URL,
    maxRetries: RETRIES,
    timeout: TIMEOUT_MS,
    fetch: async (url, init) => {
      unanswered++
      const response = await doFetch(url, init)
      unanswered--
      return response
    },
  })
  try {
    const events = await client.messages.create(body, { signal })
    // Bis `message_start` ist der Verbrauch unbekannt.
    unanswered++
    for await (const event of events) {
      if (event.type === 'message_start') {
        unanswered--
        const { usage: start } = event.message
        usage = {
          calls: 1,
          inputTokens: start.input_tokens,
          outputTokens: start.output_tokens,
          cacheReadTokens: start.cache_read_input_tokens ?? 0,
          cacheWriteTokens: start.cache_creation_input_tokens ?? 0,
        }
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield event.delta.text
      } else if (event.type === 'message_delta' && usage) {
        stopReason = event.delta.stop_reason
        // Die Zahlen am Ende gelten für den ganzen Aufruf.
        const { usage: end } = event
        usage = {
          calls: 1,
          inputTokens: end.input_tokens ?? usage.inputTokens,
          outputTokens: end.output_tokens,
          cacheReadTokens: end.cache_read_input_tokens ?? usage.cacheReadTokens,
          cacheWriteTokens: end.cache_creation_input_tokens ?? usage.cacheWriteTokens,
        }
        complete = true
      }
    }
    if (!complete) throw new Error('Antwort endet zu früh')
    return { stopReason, usage: usage ?? NO_TOKENS }
  } catch (cause) {
    // Meldungen des SDK geben die Antwort der API wieder, deshalb nur Art und Status.
    const status =
      cause instanceof Anthropic.APIError && cause.status ? ` (HTTP ${cause.status})` : ''
    throw new ClaudeError(`${model}: Anfrage gescheitert${status}`, usage ?? NO_TOKENS, { cause })
  } finally {
    // Läuft auch, wenn der Aufrufer vor dem Ende aufhört zu lesen.
    // Bricht der Strom ab, ist die Länge der Ausgabe unbekannt: Im Limit zählt die volle.
    const counted = usage && !complete ? { ...usage, outputTokens: maxTokens } : usage
    reservation.settle({ usage: counted, unanswered, ok: complete })
    if (usage) {
      const { calls: _, ...tokens } = usage
      options.recordUsage?.({ purpose, provider: 'anthropic', model, ...tokens })
      log?.(
        `Claude ${purpose} ${model}: ein ${tokens.inputTokens}, aus ${tokens.outputTokens}, Cache gelesen ${tokens.cacheReadTokens}, geschrieben ${tokens.cacheWriteTokens}; insgesamt ${usd(budget.spentUsd())} von ${usd(budget.limitUsd)}`,
      )
    }
  }
}
