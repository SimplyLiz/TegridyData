import type { TokenCounts } from '../shared/admin.ts'

/** Läuft auf eigener Hardware und kostet je Token nichts. */
const LOCAL_PROVIDERS: readonly string[] = ['ollama']

export const isLocal = (provider: string): boolean => LOCAL_PROVIDERS.includes(provider)

interface Price {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

const embedding = (input: number): Price => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 })

/** US-Dollar je Million Tokens, Stand 2026-12-15. Quellen: docs/architecture/admin.md. */
const PRICES = new Map<string, Price>([
  ['openai/text-embedding-3-small', embedding(0.02)],
  ['openai/text-embedding-3-large', embedding(0.13)],
  // Cache schreiben zum Preis für fünf Minuten; eine Stunde kostet 8 $.
  ['anthropic/claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
])

/** null: Preis nicht hinterlegt. Nie 0, sonst sähe ein bezahltes Modell kostenlos aus. */
export function costUsd(provider: string, model: string, tokens: TokenCounts): number | null {
  if (isLocal(provider)) return 0
  const price = PRICES.get(`${provider}/${model}`)
  if (!price) return null
  return (
    (tokens.inputTokens * price.input +
      tokens.outputTokens * price.output +
      tokens.cacheReadTokens * price.cacheRead +
      tokens.cacheWriteTokens * price.cacheWrite) /
    1_000_000
  )
}
