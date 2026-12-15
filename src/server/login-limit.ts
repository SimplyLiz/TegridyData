export const MAX_FAILURES = 5
export const WINDOW_MS = 15 * 60 * 1000

/** Fehlversuche je Adresse. Im Speicher: Ein Neustart setzt sie zurück. */
export class LoginLimit {
  readonly #failures = new Map<string, { count: number; until: number }>()

  /**
   * Zählt den Versuch schon vor der Prüfung, sonst kämen gleichzeitige Anfragen alle durch.
   * Gibt die Wartezeit in Sekunden zurück, 0 heißt erlaubt.
   */
  attempt(address: string): number {
    const now = Date.now()
    for (const [key, entry] of this.#failures) if (entry.until <= now) this.#failures.delete(key)
    const entry = this.#failures.get(address) ?? { count: 0, until: now + WINDOW_MS }
    if (entry.count >= MAX_FAILURES) return Math.ceil((entry.until - now) / 1000)
    entry.count++
    this.#failures.set(address, entry)
    return 0
  }

  success(address: string): void {
    this.#failures.delete(address)
  }
}
