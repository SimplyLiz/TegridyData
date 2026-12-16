import * as z from 'zod'
import type { UsageRecorder } from '../admin/usage.ts'
import type { KnowledgePurpose, TokenCounts } from '../shared/admin.ts'

export interface StructuredRequest<T> {
  /** Wofür die Kostenansicht den Verbrauch zählt. */
  purpose: KnowledgePurpose
  system: string
  user: string
  /** Objekte als `z.strictObject`: Nur dann verbietet auch das JSON-Schema fremde Felder. */
  schema: z.ZodType<T>
  /** Vor der Antwort nachdenken. Sonnet und das lokale Modell folgen dem, Haiku antwortet wie sonst. */
  think?: boolean
}

export interface StructuredResult<T> {
  value: T
  /** Summe aller Versuche. */
  usage: TokenCounts
}

/** Modell mit strukturierter Ausgabe. Aufrufer kennen weder Anbieter noch Zahl der Versuche. */
export interface StructuredModel {
  readonly name: string
  /** Was zurückkommt, hat zod geprüft. Wirft sonst immer `StructuredModelError`. */
  generate<T>(request: StructuredRequest<T>, signal: AbortSignal): Promise<StructuredResult<T>>
}

/**
 * - `form`: auch der zweite Versuch passt nicht zum Schema
 * - `abgeschnitten`: die Ausgabe stieß an die Längengrenze
 * - `abgelehnt`: das Modell verweigert die Ausgabe
 * - `abgebrochen`: das Signal des Aufrufers
 * - `limit`: das Kostenlimit lässt den Aufruf nicht zu, es ging nichts hinaus
 * - `anfrage`: Netz, HTTP-Status oder unlesbare Antwort
 */
export type StructuredFailure =
  'form' | 'abgeschnitten' | 'abgelehnt' | 'abgebrochen' | 'limit' | 'anfrage'

/** Die Meldung enthält nie Inhalte aus Prompt oder Ausgabe. */
export class StructuredModelError extends Error {
  override name = 'StructuredModelError'
  readonly failure: StructuredFailure
  /** Auch ein gescheiterter Aufruf hat Tokens verbraucht. */
  readonly usage: TokenCounts

  constructor(
    failure: StructuredFailure,
    message: string,
    usage: TokenCounts,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.failure = failure
    this.usage = usage
  }
}

export const NO_TOKENS: Readonly<TokenCounts> = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
}

export function addTokens(a: TokenCounts, b: TokenCounts): TokenCounts {
  return {
    calls: a.calls + b.calls,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  }
}

/** `input`, weil das Modell liefert, was zod erst danach umformt. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: 'input' })
  return rest
}

export interface OpenAiStructuredOptions {
  /** Mit `/v1`, ohne Schrägstrich am Ende. */
  baseUrl: string
  apiKey: string
  model: string
  maxTokens?: number
  fetch?: typeof fetch
  recordUsage?: UsageRecorder
}

export const MAX_TOKENS = 8000
/** Mit Nachdenken. Mehr dauerte auf LisaPC länger als die 5 Minuten, die `fetch` wartet. */
export const THINKING_MAX_TOKENS = 16_000
export const ATTEMPTS = 2

interface Message {
  role: 'system' | 'user' | 'assistant'
  content: string
}
type CorrectionMessage = Message & { role: 'user' | 'assistant' }

interface Completion {
  choices?: { message?: { content?: string | null }; finish_reason?: string | null }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
}

export type Checked<T> =
  | { ok: true; value: T }
  /**
   * `hint` geht ans Modell, `problem` in die Fehlermeldung und nennt deshalb keine Inhalte. Eigene
   * Prüfungen (`custom`) stehen dort im Wortlaut, ihre Meldungen dürfen also keine Inhalte nennen.
   */
  | { ok: false; hint: string; problem: string }

export function checkOutput<T>(content: string, schema: z.ZodType<T>): Checked<T> {
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch {
    const problem = 'kein gültiges JSON'
    return { ok: false, hint: problem, problem }
  }
  const result = schema.safeParse(json)
  if (result.success) return { ok: true, value: result.data }
  const { issues } = result.error
  const lines = (textOf: (issue: (typeof issues)[number]) => string) =>
    issues.map((issue) => `${issue.path.join('.') || 'Ausgabe'}: ${textOf(issue)}`)
  return {
    ok: false,
    hint: lines((issue) => issue.message).join('\n'),
    problem: lines((i) => (i.code === 'custom' ? i.message : i.code)).join(', '),
  }
}

/**
 * PolyStrata prüft die fertige Ausgabe selbst und meldet eine unbrauchbare als HTTP 502 mit diesem
 * Code. Das ist ein Fehler des Modells und keiner der Verbindung: Dieselbe Anfrage scheitert wieder.
 */
async function rejectedOutput(response: Response): Promise<string | null> {
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: unknown; message?: unknown }
  } | null
  if (body?.error?.code !== 'structured_output_failed') return null
  return String(body.error.message ?? '').slice(0, 500)
}

export function correction(output: string, hint: string): CorrectionMessage[] {
  return [
    { role: 'assistant', content: output || '(leer)' },
    {
      role: 'user',
      content: `Deine Ausgabe passt nicht zum Schema:\n${hint}\n\nGib die vollständige Ausgabe noch einmal in der richtigen Form aus.`,
    },
  ]
}

/**
 * Entwicklungsmodell auf LisaPC. `strict` garantiert dort nichts: Das Modell ignorierte `maxLength`,
 * deshalb prüft zod jede Ausgabe. Bei Temperatur 0 käme dieselbe Anfrage gleich falsch zurück,
 * der zweite Versuch nennt dem Modell deshalb seine Fehler.
 */
export function openAiStructuredModel(options: OpenAiStructuredOptions): StructuredModel {
  const { model } = options
  const doFetch = options.fetch ?? fetch

  async function complete(
    messages: Message[],
    schema: object,
    think: boolean,
    signal: AbortSignal,
  ) {
    const response = await doFetch(`${options.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        chat_template_kwargs: { enable_thinking: think },
        max_tokens: options.maxTokens ?? (think ? THINKING_MAX_TOKENS : MAX_TOKENS),
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'ausgabe', strict: true, schema },
        },
        messages,
      }),
      signal,
    })
    if (!response.ok) {
      const rejected = await rejectedOutput(response)
      if (rejected !== null) return { rejected }
      throw new Error(`HTTP ${response.status}`)
    }
    return (await response.json()) as Completion
  }

  return {
    name: model,
    async generate<T>(
      { purpose, system, user, schema, think = false }: StructuredRequest<T>,
      signal: AbortSignal,
    ) {
      let thinking = think
      const jsonSchema = jsonSchemaOf(schema)
      const messages: Message[] = [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ]
      let usage: TokenCounts = { ...NO_TOKENS }
      let problem = ''
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        let completion: Completion | { rejected: string }
        try {
          completion = await complete(messages, jsonSchema, thinking, signal)
        } catch (cause) {
          const failure = signal.aborted ? 'abgebrochen' : 'anfrage'
          const reason = signal.aborted ? 'abgebrochen' : 'Anfrage gescheitert'
          throw new StructuredModelError(failure, `${model}: ${reason}`, usage, { cause })
        }
        if ('rejected' in completion) {
          // Der Server nennt weder die Ausgabe noch ihren Verbrauch, gezählt wird nur der Aufruf.
          usage = addTokens(usage, { ...NO_TOKENS, calls: 1 })
          problem = 'vom Server verworfen'
          messages.push(...correction('', completion.rejected))
          continue
        }
        const spent = {
          inputTokens: completion.usage?.prompt_tokens ?? 0,
          outputTokens: completion.usage?.completion_tokens ?? 0,
        }
        usage = addTokens(usage, { ...NO_TOKENS, calls: 1, ...spent })
        options.recordUsage?.({ purpose, provider: 'lisapc', model, ...spent })
        const choice = completion.choices?.[0]
        if (choice?.finish_reason === 'length') {
          // Wer sich beim Nachdenken verrennt, antwortet eben ohne. Sonst scheiterte das ganze Dokument.
          if (thinking && attempt < ATTEMPTS) {
            thinking = false
            continue
          }
          // Ein zweiter Versuch liefe in dieselbe Grenze.
          throw new StructuredModelError('abgeschnitten', `${model}: Ausgabe abgeschnitten`, usage)
        }
        if (choice?.finish_reason === 'content_filter') {
          throw new StructuredModelError('abgelehnt', `${model}: Ausgabe abgelehnt`, usage)
        }
        const content = choice?.message?.content ?? ''
        const checked = checkOutput(content, schema)
        if (checked.ok) return { value: checked.value, usage }
        problem = checked.problem
        messages.push(...correction(content, checked.hint))
      }
      throw new StructuredModelError('form', `${model}: falsche Form (${problem})`, usage)
    },
  }
}
