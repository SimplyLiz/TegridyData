export const MAX_FAILURES = 5
/** Je Konto mehr als je Adresse: Wer einen Namen kennt, soll das Konto nicht mit fünf Versuchen sperren. */
export const ACCOUNT_MAX_FAILURES = 10
export const WINDOW_MS = 15 * 60 * 1000

/** Fehlversuche je Schlüssel (Adresse oder Konto). Im Speicher: Ein Neustart setzt sie zurück. */
export class LoginLimit {
  readonly #failures = new Map<string, { count: number; until: number }>()
  readonly #max: number

  constructor(maxFailures = MAX_FAILURES) {
    this.#max = maxFailures
  }

  /**
   * Zählt den Versuch schon vor der Prüfung, sonst kämen gleichzeitige Anfragen alle durch.
   * Gibt die Wartezeit in Sekunden zurück, 0 heißt erlaubt.
   */
  attempt(key: string): number {
    const now = Date.now()
    for (const [k, entry] of this.#failures) if (entry.until <= now) this.#failures.delete(k)
    const entry = this.#failures.get(key) ?? { count: 0, until: now + WINDOW_MS }
    if (entry.count >= this.#max) return Math.ceil((entry.until - now) / 1000)
    entry.count++
    this.#failures.set(key, entry)
    return 0
  }

  success(key: string): void {
    this.#failures.delete(key)
  }
}

/**
 * Adresse und Konto zugleich: Die Adresse bremst einen Angreifer, das Konto viele Adressen gegen
 * einen Namen. Gesperrt ist, sobald eine der beiden Grenzen erreicht ist.
 */
export class LoginLimits {
  readonly #byAddress = new LoginLimit(MAX_FAILURES)
  readonly #byAccount = new LoginLimit(ACCOUNT_MAX_FAILURES)

  attempt(address: string, account: string): number {
    const wait = this.#byAddress.attempt(address)
    if (wait > 0) return wait
    return this.#byAccount.attempt(account)
  }

  success(address: string, account: string): void {
    this.#byAddress.success(address)
    this.#byAccount.success(account)
  }
}
