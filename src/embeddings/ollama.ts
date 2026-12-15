import type { Embedder, EmbedKind } from './embedder.ts'

export interface OllamaOptions {
  model?: string
  baseUrl?: string
  batchSize?: number
  fetch?: typeof fetch
}

/** Lokales Ollama über /api/embed. `truncate: false`: zu lange Texte sind ein Fehler, kein stilles Kürzen. */
export function ollamaEmbedder(options: OllamaOptions = {}): Embedder {
  const model = options.model ?? 'bge-m3'
  const baseUrl = options.baseUrl ?? 'http://localhost:11434'
  const batchSize = options.batchSize ?? 16
  const doFetch = options.fetch ?? fetch

  async function embedBatch(texts: string[]): Promise<Float32Array[]> {
    const response = await doFetch(`${baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, input: texts, truncate: false }),
    })
    if (!response.ok) {
      throw new Error(`Ollama: HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
    }
    const body = (await response.json()) as { embeddings?: unknown }
    const rows = body.embeddings
    if (!Array.isArray(rows) || rows.length !== texts.length) {
      throw new Error(
        `Ollama: ${texts.length} Vektoren erwartet, ${Array.isArray(rows) ? rows.length : 'keine'} erhalten`,
      )
    }
    return rows.map((row, i) => {
      if (!Array.isArray(row) || row.length === 0) throw new Error(`Ollama: Vektor ${i} leer`)
      if (!row.every((v) => typeof v === 'number' && Number.isFinite(v))) {
        throw new Error(`Ollama: Vektor ${i} enthält nicht endliche Werte`)
      }
      return Float32Array.from(row as number[])
    })
  }

  return {
    model,
    async embed(texts: string[], _kind: EmbedKind) {
      const result: Float32Array[] = []
      for (let i = 0; i < texts.length; i += batchSize) {
        result.push(...(await embedBatch(texts.slice(i, i + batchSize))))
      }
      const dimension = result[0]?.length
      if (result.some((v) => v.length !== dimension)) {
        throw new Error('Ollama: Vektoren haben uneinheitliche Dimension')
      }
      return result
    },
  }
}
