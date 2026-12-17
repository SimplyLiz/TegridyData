import type { Budget } from '../admin/budget.ts'
import type { UsageRecorder } from '../admin/usage.ts'
import { NO_TOKENS } from '../model/structured.ts'
import type { Embedder, EmbedKind } from './embedder.ts'

export const OPENAI_MODELS = ['text-embedding-3-small', 'text-embedding-3-large'] as const
export type OpenAiModel = (typeof OPENAI_MODELS)[number]

export interface OpenAiOptions {
  model: OpenAiModel
  /** Wird vor jedem Aufruf gefragt: Ein neuer Schlüssel gilt ohne Neustart. */
  apiKey: () => string | null
  batchSize?: number
  fetch?: typeof fetch
  recordUsage?: UsageRecorder
  /** Ohne Budget geht jeder Aufruf hinaus; nur für Skripte und Tests. Der Server gibt immer eins mit. */
  budget?: Budget
}

/** Ein Token umfasst mindestens ein Byte UTF-8, mehr Tokens als Bytes kann ein Text nicht haben. */
const worstTokens = (texts: string[]): number =>
  texts.reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0)

const TIMEOUT_MS = 60_000

/** OpenAI über /v1/embeddings. Zu lange Texte lehnt die API ab, gekürzt wird nie. */
export function openAiEmbedder(options: OpenAiOptions): Embedder {
  const { model } = options
  // Erlaubt sind 2048 Texte und 300.000 Tokens je Anfrage, bei höchstens 8192 Tokens je Text.
  const batchSize = options.batchSize ?? 32
  const doFetch = options.fetch ?? fetch

  async function request(texts: string[]): Promise<unknown> {
    const key = options.apiKey()
    if (!key) throw new Error('OpenAI: kein lesbarer Schlüssel, im Admin-Bereich hinterlegen')
    let response: Response
    try {
      response = await doFetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, input: texts, encoding_format: 'float' }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      // Ohne den Grund selbst: Der Fehler eines fetch kann Kopfzeilen und damit den Schlüssel nennen.
      const timeout = error instanceof Error && error.name === 'TimeoutError'
      throw new Error(`OpenAI: ${timeout ? 'Zeitüberschreitung' : 'nicht erreichbar'}`)
    }
    // Nur der Status: Die Meldung zu einem falschen Schlüssel enthält Teile davon.
    if (!response.ok) throw new Error(`OpenAI: HTTP ${response.status}`)
    try {
      return await response.json()
    } catch {
      throw new Error('OpenAI: Antwort nicht lesbar')
    }
  }

  async function embedBatch(texts: string[], kind: EmbedKind): Promise<Float32Array[]> {
    const purpose = kind === 'passage' ? 'import' : 'suche'
    // Wirft BudgetError, bevor etwas hinausgeht.
    const reservation = options.budget?.reserve({
      useCase: 'embeddings',
      purpose,
      provider: 'openai',
      model,
      worst: { ...NO_TOKENS, inputTokens: worstTokens(texts) },
      attempts: 1,
    })
    let tokens: number | null = null
    let body: { data?: unknown; usage?: { prompt_tokens?: unknown } } | null
    try {
      body = (await request(texts)) as typeof body
      const reported = body?.usage?.prompt_tokens
      if (typeof reported === 'number' && Number.isSafeInteger(reported) && reported >= 0) {
        tokens = reported
      }
    } finally {
      // Ohne gemeldete Tokens ist unbekannt, was berechnet wurde: Dann zählt der schlimmste Fall.
      reservation?.settle({
        usage: tokens === null ? null : { ...NO_TOKENS, inputTokens: tokens },
        unanswered: tokens === null ? 1 : 0,
        ok: tokens !== null,
      })
    }
    // Vor der Prüfung der Vektoren: Bezahlt ist der Aufruf auch, wenn sie unbrauchbar sind.
    if (tokens !== null) {
      options.recordUsage?.({ purpose, provider: 'openai', model, inputTokens: tokens })
    }
    const rows = body?.data
    if (!Array.isArray(rows) || rows.length !== texts.length) {
      throw new Error(
        `OpenAI: ${texts.length} Vektoren erwartet, ${Array.isArray(rows) ? rows.length : 'keine'} erhalten`,
      )
    }
    const result = new Array<Float32Array | undefined>(texts.length).fill(undefined)
    for (const row of rows as ({ index?: unknown; embedding?: unknown } | null)[]) {
      const index = row?.index
      const vector = row?.embedding
      if (typeof index !== 'number' || !(index in result) || result[index]) {
        throw new Error('OpenAI: Vektoren lassen sich nicht zuordnen')
      }
      if (
        !Array.isArray(vector) ||
        vector.length === 0 ||
        !vector.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) {
        throw new Error(`OpenAI: Vektor ${index} ist leer oder enthält nicht endliche Werte`)
      }
      result[index] = Float32Array.from(vector as number[])
    }
    return result as Float32Array[]
  }

  return {
    model,
    async embed(texts, kind) {
      const result: Float32Array[] = []
      for (let i = 0; i < texts.length; i += batchSize) {
        result.push(...(await embedBatch(texts.slice(i, i + batchSize), kind)))
      }
      const dimension = result[0]?.length
      if (result.some((v) => v.length !== dimension)) {
        throw new Error('OpenAI: Vektoren haben uneinheitliche Dimension')
      }
      return result
    },
  }
}
