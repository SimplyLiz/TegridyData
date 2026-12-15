import type { UsageRecorder } from '../admin/usage.ts'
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
}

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
    const body = (await request(texts)) as {
      data?: unknown
      usage?: { prompt_tokens?: unknown }
    } | null
    const tokens = body?.usage?.prompt_tokens
    // Vor der Prüfung der Vektoren: Bezahlt ist der Aufruf auch, wenn sie unbrauchbar sind.
    if (typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= 0) {
      options.recordUsage?.({
        purpose: kind === 'passage' ? 'import' : 'suche',
        provider: 'openai',
        model,
        inputTokens: tokens,
      })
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
