import type { TokenCounts } from '../shared/admin.ts'

/** Läuft auf eigener Hardware (Ollama, LisaPC) und kostet je Token nichts. */
const LOCAL_PROVIDERS: readonly string[] = ['ollama', 'lisapc']

export const isLocal = (provider: string): boolean => LOCAL_PROVIDERS.includes(provider)

interface Price {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Preis für eine Anfrage, deren Prompt über `LONG_PROMPT_TOKENS` liegt. */
  long?: Omit<Price, 'long'>
}

/** Ab mehr Prompt-Tokens je Anfrage (Eingabe + Cache gelesen + Cache geschrieben) gilt der höhere Preis. Genau diese Zahl noch nicht. */
export const LONG_PROMPT_TOKENS = 100_000

/** Der Preis hängt an einer einzelnen Anfrage. Summen über mehrere müssen vorher nach diesem Maß getrennt sein. */
export const isLongPrompt = (
  t: Pick<TokenCounts, 'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens'>,
): boolean => t.inputTokens + t.cacheReadTokens + t.cacheWriteTokens > LONG_PROMPT_TOKENS

const embedding = (input: number): Price => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 })

/** US-Dollar je Million Tokens, Stand 2026-12-16. Quellen: docs/architecture/admin.md. */
const PRICES = new Map<string, Price>([
  ['openai/text-embedding-3-small', embedding(0.02)],
  ['openai/text-embedding-3-large', embedding(0.13)],
  // Cache schreiben zum Preis für fünf Minuten; eine Stunde kostet 8 $.
  ['anthropic/claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
  ['anthropic/claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
  [
    'anthropic/claude-haiku-5-5',
    {
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
      long: { input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 },
    },
  ],
])

/**
 * Kosten von `tokens` als EINE Anfrage; die Preisstufe folgt aus ihrer Länge.
 * Eine Summe mehrerer Anfragen gehört nicht hierher, sondern an `costUsdAt` mit der Stufe jeder Anfrage.
 * null: Preis nicht hinterlegt. Nie 0, sonst sähe ein bezahltes Modell kostenlos aus.
 */
export function costUsd(provider: string, model: string, tokens: TokenCounts): number | null {
  return costUsdAt(provider, model, tokens, isLongPrompt(tokens))
}

/** Wie `costUsd`, aber mit vorgegebener Stufe für Tokens, die schon aus Anfragen derselben Stufe summiert sind. */
export function costUsdAt(
  provider: string,
  model: string,
  tokens: TokenCounts,
  long: boolean,
): number | null {
  if (isLocal(provider)) return 0
  const entry = PRICES.get(`${provider}/${model}`)
  if (!entry) return null
  const price = long && entry.long ? entry.long : entry
  return (
    (tokens.inputTokens * price.input +
      tokens.outputTokens * price.output +
      tokens.cacheReadTokens * price.cacheRead +
      tokens.cacheWriteTokens * price.cacheWrite) /
    1_000_000
  )
}
