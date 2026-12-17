/** Vertrag zwischen Server und Admin-Oberfläche, nur Typen. */

export type KeyProvider = 'anthropic' | 'openai'

export interface AdminSessionView {
  /** false: Das angemeldete Konto ist kein Admin. */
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

/** Woher ein Wert kommt: Admin-Bereich, Umgebungsvariable oder eingebauter Standard. */
export type SettingSource = 'db' | 'env' | 'default'
export type ModelSettingKey = 'answerModel' | 'knowledgeModel' | 'embeddings'

export interface ModelSettingView {
  /** Gilt ab dem nächsten Start; `off` schaltet das Sprachmodell aus. */
  value: string
  source: SettingSource
  /** Mit diesem Wert läuft der Server gerade. */
  running: string
  options: string[]
}

export type ModelsView = Record<ModelSettingKey, ModelSettingView> & {
  /** true: Gespeichertes wirkt erst nach einem Neustart. */
  restartPending: boolean
  /** true: Der Server startet nach dem Speichern selbst neu (ANCS_RESTART_ON_SETTINGS=1). */
  restartsItself: boolean
  /** ANCS_DEV_MODEL, nur zum Entwickeln: springt ein, wo weder Admin noch Umgebung etwas wählen. */
  devModel: string | null
}

/** Fehlt ein Feld, bleibt es; null setzt es auf Umgebungsvariable oder Standard zurück. */
export type ModelsInput = { [K in ModelSettingKey]?: string | null | undefined }

export interface ModelsSavedView extends ModelsView {
  /** true: Der Server beendet sich gleich und wird vom Dienst neu gestartet. */
  restarting: boolean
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
