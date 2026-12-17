/** Harte Obergrenze für alles, was Geld kostet: Claude und OpenAI-Embeddings. Vertrag: docs/architecture/claude.md */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NO_TOKENS } from '../model/structured.ts'
import type { TokenCounts, UsagePurpose } from '../shared/admin.ts'
import { currentAccount } from './account.ts'
import { costUsd } from './prices.ts'

/** Für alle Läufe, Skripte und Datenordner auf diesem Rechner zusammen: drei Konten zu je `ACCOUNT_LIMIT_USD`. Erhöhen heißt: hier ändern. */
export const LIMIT_USD = 15

/** Je Konto, insgesamt und nicht je Monat. Gilt zusätzlich zu `LIMIT_USD` und den Freigaben. */
export const ACCOUNT_LIMIT_USD = 5

/** Wofür der Betreiber Geld einzeln freigibt. Ohne Freigabe geht kein Aufruf hinaus. */
export const USE_CASES = ['antworten', 'wissen', 'gegenpruefung', 'embeddings'] as const
export type UseCase = (typeof USE_CASES)[number]

/** Absichtlich nicht im Datenordner: Eine leere App finge sonst wieder bei null an. */
export const budgetPath = (): string => join(homedir(), '.ancs', 'claude-budget.db')

/** Bezahlte Anbieter. Lokale Modelle kosten nichts und laufen nicht durch das Budget. */
export type PaidProvider = 'anthropic' | 'openai'

export class BudgetError extends Error {
  override name = 'BudgetError'
}

/** Das Konto hat seinen Betrag verbraucht. Eine Freigabe ändert daran nichts. */
export class AccountLimitError extends BudgetError {
  override name = 'AccountLimitError'
}

export interface PlannedCall {
  useCase: UseCase
  purpose: UsagePurpose
  /** Ohne Angabe Anthropic. */
  provider?: PaidProvider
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

export interface Release {
  id: number
  usd: number
  /** Einschließlich offener Reservierungen. */
  spentUsd: number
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
  readonly #accountLimitUsd: number | null
  readonly #db: DatabaseSync

  /** Mit `accountLimitUsd` geht ohne Konto nichts hinaus. Skripte arbeiten für niemanden und lassen es weg. */
  constructor(options: {
    path: string
    run: string
    limitUsd?: number
    accountLimitUsd?: number
  }) {
    this.#accountLimitUsd = options.accountLimitUsd ?? null
    this.run = options.run
    this.limitUsd = options.limitUsd ?? LIMIT_USD
    if (options.path !== ':memory:') mkdirSync(dirname(options.path), { recursive: true })
    this.#db = new DatabaseSync(options.path)
    // Server und Skripte schreiben in dieselbe Datei.
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS release (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        use_case TEXT NOT NULL,
        usd REAL NOT NULL CHECK (usd >= 0)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS call (
        id INTEGER PRIMARY KEY,
        release_id INTEGER NOT NULL REFERENCES release(id),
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
    this.#addAccountColumn()
  }

  /** Dateien von vor den Grenzen je Konto haben die Spalte nicht. Alte Aufrufe gehören zu keinem Konto. */
  #addAccountColumn(): void {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const columns = this.#db.prepare('PRAGMA table_info(call)').all()
      if (!columns.some((column) => column.name === 'account')) {
        this.#db.exec('ALTER TABLE call ADD COLUMN account TEXT')
      }
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
  }

  /** Einschließlich offener Reservierungen. */
  accountSpentUsd(account: string): number {
    const row = this.#db
      .prepare('SELECT coalesce(sum(cost_usd), 0) AS spent FROM call WHERE account = ?')
      .get(account)
    return Number(row?.spent)
  }

  /** Einschließlich offener Reservierungen. */
  spentUsd(): number {
    const row = this.#db.prepare('SELECT coalesce(sum(cost_usd), 0) AS spent FROM call').get()
    return Number(row?.spent)
  }

  /** Der Betrag gilt ab jetzt und ersetzt den Rest der vorigen Freigabe. 0 nimmt sie zurück. */
  release(useCase: UseCase, amount: number): void {
    if (!(amount >= 0 && amount <= this.limitUsd)) {
      throw new BudgetError(`Möglich sind 0 bis ${usd(this.limitUsd)}.`)
    }
    this.#db
      .prepare('INSERT INTO release (at, use_case, usd) VALUES (?, ?, ?)')
      .run(Date.now(), useCase, amount)
  }

  /** Letzte Freigabe, null ohne eine. */
  released(useCase: UseCase): Release | null {
    const row = this.#db
      .prepare(
        `SELECT r.id, r.usd, (SELECT coalesce(sum(cost_usd), 0) FROM call WHERE release_id = r.id)
           AS spentUsd
         FROM release r WHERE use_case = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(useCase)
    return (row as unknown as Release | undefined) ?? null
  }

  /** Wirft `BudgetError`, wenn der schlimmste Fall nicht mehr passt. Dann darf nichts hinausgehen. */
  reserve({
    useCase,
    purpose,
    provider = 'anthropic',
    model,
    worst,
    attempts,
  }: PlannedCall): Reservation {
    const single = costUsd(provider, model, worst)
    if (single === null) {
      throw new BudgetError(`Für ${model} ist kein Preis hinterlegt, der Aufruf unterbleibt.`)
    }
    const reserved = single * attempts
    const account = currentAccount()
    // Prüfen und Eintragen in einem Zug, sonst passten zwei Prozesse zugleich in denselben Rest.
    this.#db.exec('BEGIN IMMEDIATE')
    let id: number | bigint
    try {
      this.#checkAccount(account, reserved)
      const release = this.released(useCase)
      if (!release || release.spentUsd + reserved > release.usd) {
        throw new BudgetError(
          `Für „${useCase}“ sind ${usd(release?.usd ?? 0)} freigegeben und ${usd(release?.spentUsd ?? 0)} davon verbraucht oder reserviert, der Aufruf könnte ${usd(reserved)} kosten.`,
        )
      }
      const spent = this.spentUsd()
      if (spent + reserved > this.limitUsd) {
        throw new BudgetError(
          `Kostenlimit: ${usd(spent)} von ${usd(this.limitUsd)} sind verbraucht oder reserviert, der Aufruf könnte ${usd(reserved)} kosten.`,
        )
      }
      id = this.#db
        .prepare(
          `INSERT INTO call (release_id, at, run, purpose, model, status, cost_usd, account)
           VALUES (?, ?, ?, ?, ?, 'offen', ?, ?)`,
        )
        .run(release.id, Date.now(), this.run, purpose, model, reserved, account).lastInsertRowid
      this.#db.exec('COMMIT')
    } catch (error) {
      this.#db.exec('ROLLBACK')
      throw error
    }
    return {
      settle: ({ usage, unanswered, ok }) => {
        const tokens = usage ?? NO_TOKENS
        const cost = (costUsd(provider, model, tokens) ?? 0) + unanswered * single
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

  #checkAccount(account: string | null, reserved: number): void {
    const limit = this.#accountLimitUsd
    if (limit === null) return
    if (account === null)
      throw new BudgetError('Der Aufruf gehört zu keinem Konto und unterbleibt.')
    const spent = this.accountSpentUsd(account)
    if (spent + reserved > limit) {
      throw new AccountLimitError(
        `Konto ${account}: ${usd(spent)} von ${usd(limit)} sind verbraucht oder reserviert, der Aufruf könnte ${usd(reserved)} kosten.`,
      )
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
