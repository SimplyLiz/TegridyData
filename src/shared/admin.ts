/** Vertrag zwischen Server und Admin-Oberfläche, nur Typen. */

export type KeyProvider = 'anthropic' | 'openai'

export interface AdminSessionView {
  /** false: Auf dem Server fehlt ANCS_ADMIN_PASSWORD_HASH. */
  enabled: boolean
  loggedIn: boolean
}

/** Der Klartext kommt in keiner Antwort vor. */
export interface ApiKeyView {
  id: string
  provider: KeyProvider
  last4: string
  createdAt: string
  /** false: mit dem jetzigen ANCS_MASTER_KEY nicht zu entschlüsseln. */
  readable: boolean
}

export interface ApiKeysView {
  /** false: Auf dem Server fehlt ANCS_MASTER_KEY, Schlüssel lassen sich nicht speichern. */
  storable: boolean
  /** Höchstens einer je Anbieter. */
  keys: ApiKeyView[]
}

export interface KeyTestView {
  result: 'ok' | 'abgelehnt' | 'limit' | 'timeout' | 'nicht_erreichbar' | 'unerwartet'
}

export type UsagePurpose = 'import' | 'suche' | 'antwort' | KnowledgePurpose
/** Die beiden Schritte der Wissensebene. Die Nachprüfung einer neuen Fassung zählt zum Abgleich. */
export type KnowledgePurpose = 'erschliessen' | 'abgleichen'
export type UsageDays = 7 | 30 | 90

export interface TokenCounts {
  calls: number
  /** Ohne Cache, wie bei Anthropic. */
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface UsageGroup extends TokenCounts {
  provider: string
  model: string
  purpose: UsagePurpose
  /** US-Dollar, lokal 0. null: Für das Modell ist kein Preis hinterlegt. */
  costUsd: number | null
}

export interface CostSum {
  /** US-Dollar, Summe der Modelle mit Preis. */
  costUsd: number
  /** true: Mindestens ein Modell ohne Preis fehlt in `costUsd`. */
  incomplete: boolean
}

export interface UsageProvider extends TokenCounts, CostSum {
  provider: string
  /** Eigene Hardware, kostet nichts. */
  local: boolean
}

export interface UsageDay {
  /** YYYY-MM-DD in Europe/Vienna. */
  day: string
  models: { provider: string; model: string; tokens: number }[]
}

export interface UsageView {
  days: UsageDays
  total: TokenCounts & CostSum
  /** Absteigend nach Kosten, dann nach Tokens. */
  providers: UsageProvider[]
  /** Absteigend nach Tokens. */
  groups: UsageGroup[]
  /** Lückenlos, ältester Tag zuerst, der letzte ist heute. */
  perDay: UsageDay[]
}
