import type { DatabaseSync } from 'node:sqlite'
import { LONG_PROMPT_TOKENS } from '../admin/prices.ts'
import type { KeyProvider, TokenCounts, UsageGroup, UsagePurpose } from '../shared/admin.ts'

export interface ApiKeyRow {
  id: string
  provider: KeyProvider
  /** Chiffrat, siehe src/admin/crypto.ts. */
  payload: Uint8Array
  last4: string
  createdAt: string
}

export interface UsageRow extends Omit<TokenCounts, 'calls'> {
  purpose: UsagePurpose
  provider: string
  model: string
}

/** Summe von Anfragen derselben Preisstufe. */
export type UsageSlice = Omit<UsageGroup, 'costUsd'> & { long: boolean }

/** SQL des Admin-Bereichs, auf der Verbindung des Store. */
export class AdminStore {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  // --- Sitzungen ---

  /** Ersetzt eine frühere Admin-Session derselben Sitzung. false: Die normale Sitzung ist vorbei. */
  createSession(tokenHash: string, sessionHash: string, expiresAt: number): boolean {
    const now = Date.now()
    this.#db.prepare('DELETE FROM admin_session WHERE expires_at <= ?').run(now)
    const { changes } = this.#db
      .prepare(
        `INSERT OR REPLACE INTO admin_session (token_hash, session_hash, expires_at)
         SELECT ?, token_hash, ? FROM session WHERE token_hash = ? AND expires_at > ?`,
      )
      .run(tokenHash, expiresAt, sessionHash, now)
    return Number(changes) > 0
  }

  hasSession(tokenHash: string, sessionHash: string): boolean {
    return !!this.#db
      .prepare(
        'SELECT 1 FROM admin_session WHERE token_hash = ? AND session_hash = ? AND expires_at > ?',
      )
      .get(tokenHash, sessionHash, Date.now())
  }

  deleteSession(sessionHash: string): void {
    this.#db.prepare('DELETE FROM admin_session WHERE session_hash = ?').run(sessionHash)
  }

  // --- API-Schlüssel ---

  apiKeys(): ApiKeyRow[] {
    return this.#db
      .prepare(
        `SELECT id, provider, payload, last4, created_at AS createdAt
         FROM api_key ORDER BY provider`,
      )
      .all() as unknown as ApiKeyRow[]
  }

  /** false, wenn es für den Anbieter schon einen gibt. */
  addApiKey(row: ApiKeyRow): boolean {
    const { changes } = this.#db
      .prepare(
        `INSERT INTO api_key (id, provider, payload, last4, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider) DO NOTHING`,
      )
      .run(row.id, row.provider, row.payload, row.last4, row.createdAt)
    return Number(changes) > 0
  }

  deleteApiKey(id: string): boolean {
    return Number(this.#db.prepare('DELETE FROM api_key WHERE id = ?').run(id).changes) > 0
  }

  // --- Einstellungen ---

  settings(): Record<string, string> {
    const rows = this.#db.prepare('SELECT key, value FROM setting').all() as {
      key: string
      value: string
    }[]
    return Object.fromEntries(rows.map((row) => [row.key, row.value]))
  }

  /** null löscht die Einstellung: Dann gilt wieder die Umgebungsvariable oder der Standard. */
  setSetting(key: string, value: string | null): void {
    if (value === null) this.#db.prepare('DELETE FROM setting WHERE key = ?').run(key)
    else {
      this.#db
        .prepare(
          'INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(key, value)
    }
  }

  // --- Tokens ---

  addUsage(at: number, row: UsageRow): void {
    this.#db
      .prepare(
        `INSERT INTO usage_event (at, purpose, provider, model,
           input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        at,
        row.purpose,
        row.provider,
        row.model,
        row.inputTokens,
        row.outputTokens,
        row.cacheReadTokens,
        row.cacheWriteTokens,
      )
  }

  /**
   * Summen ab `from` bis vor `to`, in Millisekunden. Je Anbieter, Modell und Zweck zwei Zeilen
   * möglich: `long` trennt Anfragen über der Preisschwelle von den übrigen, denn die Stufe gilt je Anfrage.
   */
  usageBetween(from: number, to: number): UsageSlice[] {
    return this.#db
      .prepare(
        `SELECT provider, model, purpose,
           input_tokens + cache_read_tokens + cache_write_tokens > ${LONG_PROMPT_TOKENS} AS long,
           count(*) AS calls,
           sum(input_tokens) AS inputTokens, sum(output_tokens) AS outputTokens,
           sum(cache_read_tokens) AS cacheReadTokens, sum(cache_write_tokens) AS cacheWriteTokens
         FROM usage_event WHERE at >= ? AND at < ? GROUP BY provider, model, purpose, long`,
      )
      .all(from, to)
      .map((r) => ({ ...r, long: r.long === 1 })) as unknown as UsageSlice[]
  }
}
