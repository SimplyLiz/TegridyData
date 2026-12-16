/** Harte Obergrenze für alles, was Claude kostet. Vertrag: docs/architecture/claude.md */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NO_TOKENS } from '../model/structured.ts'
import type { TokenCounts, UsagePurpose } from '../shared/admin.ts'
import { costUsd } from './prices.ts'

/** Für alle Läufe, Skripte und Datenordner auf diesem Rechner zusammen. Erhöhen heißt: hier ändern. */
export const LIMIT_USD = 1

/** Absichtlich nicht im Datenordner: Eine leere App finge sonst wieder bei null an. */
export const budgetPath = (): string => join(homedir(), '.ancs', 'claude-budget.db')

const PROVIDER = 'anthropic'

export class BudgetError extends Error {
  override name = 'BudgetError'
}

export interface PlannedCall {
  purpose: UsagePurpose
  model: string
  /** Obergrenze für einen einzelnen Versuch. */
  worst: TokenCounts
  /** So oft darf das SDK die Anfrage höchstens senden. */
  attempts: number
}

export interface BudgetCall {
  id: number
  at: number
  run: string
  purpose: UsagePurpose
  model: string
  /** `offen`: läuft noch oder der Prozess endete dabei. Dann zählt die Reservierung. */
  status: 'offen' | 'fertig' | 'gescheitert'
  costUsd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface RunSum {
  run: string
  calls: number
  costUsd: number
}

export interface Reservation {
  /**
   * Ersetzt die Reservierung durch die Kosten. `unanswered` sind Versuche ohne Antwort: Ob sie
   * berechnet werden, ist unbekannt, also zählen sie voll.
   */
  settle(result: { usage: TokenCounts | null; unanswered: number; ok: boolean }): void
}

export class Budget {
  readonly limitUsd: number
  readonly run: string
  readonly #db: DatabaseSync

  constructor(options: { path: string; run: string; limitUsd?: number }) {
    this.run = options.run
    this.limitUsd = options.limitUsd ?? LIMIT_USD
    if (options.path !== ':memory:') mkdirSync(dirname(options.path), { recursive: true })
    this.#db = new DatabaseSync(options.path)
    // Server und Skripte schreiben in dieselbe Datei.
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS call (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        run TEXT NOT NULL,
        purpose TEXT NOT NULL,
        model TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('offen', 'fertig', 'gescheitert')),
        cost_usd REAL NOT NULL CHECK (cost_usd >= 0),
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0
      ) STRICT;
    `)
  }

  /** Einschließlich offener Reservierungen. */
  spentUsd(): number {
    const row = this.#db.prepare('SELECT coalesce(sum(cost_usd), 0) AS spent FROM call').get()
    return Number(row?.spent)
  }

  /** Wirft `BudgetError`, wenn der schlimmste Fall nicht mehr passt. Dann darf nichts hinausgehen. */
  reserve({ purpose, model, worst, attempts }: PlannedCall): Reservation {
    const single = costUsd(PROVIDER, model, worst)
    if (single === null) {
      throw new BudgetError(`Für ${model} ist kein Preis hinterlegt, der Aufruf unterbleibt.`)
    }
    const reserved = single * attempts
    // Prüfen und Eintragen in einem Zug, sonst passten zwei Prozesse zugleich in denselben Rest.
    this.#db.exec('BEGIN IMMEDIATE')
    let id: number | bigint
    try {
      const spent = this.spentUsd()
      if (spent + reserved > this.limitUsd) {
        throw new BudgetError(
          `Kostenlimit: ${usd(spent)} von ${usd(this.limitUsd)} sind verbraucht oder reserviert, der Aufruf könnte ${usd(reserved)} kosten.`,
        )
      }
      id = this.#db
        .prepare(
          `INSERT INTO call (at, run, purpose, model, status, cost_usd)
           VALUES (?, ?, ?, ?, 'offen', ?)`,
        )
        .run(Date.now(), this.run, purpose, model, reserved).lastInsertRowid
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
    return {
      settle: ({ usage, unanswered, ok }) => {
        const tokens = usage ?? NO_TOKENS
        const cost = (costUsd(PROVIDER, model, tokens) ?? 0) + unanswered * single
        this.#db
          .prepare(
            `UPDATE call SET status = ?, cost_usd = ?, input_tokens = ?, output_tokens = ?,
               cache_read_tokens = ?, cache_write_tokens = ? WHERE id = ?`,
          )
          .run(
            ok ? 'fertig' : 'gescheitert',
            cost,
            tokens.inputTokens,
            tokens.outputTokens,
            tokens.cacheReadTokens,
            tokens.cacheWriteTokens,
            id,
          )
      },
    }
  }

  calls(run = this.run): BudgetCall[] {
    return this.#db
      .prepare(
        `SELECT id, at, run, purpose, model, status, cost_usd AS costUsd,
           input_tokens AS inputTokens, output_tokens AS outputTokens,
           cache_read_tokens AS cacheReadTokens, cache_write_tokens AS cacheWriteTokens
         FROM call WHERE run = ? ORDER BY id`,
      )
      .all(run) as unknown as BudgetCall[]
  }

  runs(): RunSum[] {
    return this.#db
      .prepare(
        `SELECT run, count(*) AS calls, sum(cost_usd) AS costUsd
         FROM call GROUP BY run ORDER BY min(id)`,
      )
      .all() as unknown as RunSum[]
  }

  close(): void {
    this.#db.close()
  }
}

export const usd = (value: number): string => `${value.toFixed(4)} $`
