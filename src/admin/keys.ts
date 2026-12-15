import { type KeyObject, randomUUID } from 'node:crypto'
import type { ApiKeysView, KeyProvider, KeyTestView } from '../shared/admin.ts'
import type { AdminStore, ApiKeyRow } from '../store/admin.ts'
import { open, seal } from './crypto.ts'

const TEST_TIMEOUT_MS = 10_000
const MIN_LENGTH = 20
const MAX_LENGTH = 512

const PROVIDERS: Record<
  KeyProvider,
  { label: string; prefix: string; modelsUrl: string; headers(key: string): Record<string, string> }
> = {
  anthropic: {
    label: 'Anthropic',
    prefix: 'sk-ant-',
    modelsUrl: 'https://api.anthropic.com/v1/models',
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01' }),
  },
  openai: {
    label: 'OpenAI',
    prefix: 'sk-',
    modelsUrl: 'https://api.openai.com/v1/models',
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
}

/** Meldung für den Nutzer oder null. Sie nennt nie den Wert. */
export function keyProblem(provider: KeyProvider, value: string): string | null {
  const { label, prefix } = PROVIDERS[provider]
  if (!/^[\x21-\x7e]*$/.test(value)) {
    return 'Der Schlüssel darf keine Leerzeichen, Umlaute oder Steuerzeichen enthalten.'
  }
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) {
    return `Der Schlüssel muss ${MIN_LENGTH} bis ${MAX_LENGTH} Zeichen lang sein.`
  }
  if (!value.startsWith(prefix)) return `Ein Schlüssel von ${label} beginnt mit ${prefix}.`
  if (provider === 'openai' && value.startsWith(PROVIDERS.anthropic.prefix)) {
    return 'Das ist ein Schlüssel von Anthropic, nicht von OpenAI.'
  }
  return null
}

export type KeyAdded =
  | { ok: true }
  | { ok: false; reason: 'ungueltig'; message: string }
  | { ok: false; reason: 'vorhanden' | 'kein_hauptschluessel' }

export interface ApiKeysDeps {
  store: AdminStore
  /** null: EVERLAST_MASTER_KEY fehlt. */
  masterKey: KeyObject | null
  fetch?: typeof fetch
}

/** Der Klartext verlässt diese Klasse nur über `reveal` und den Testaufruf beim Anbieter. */
export class ApiKeys {
  readonly #store: AdminStore
  readonly #masterKey: KeyObject | null
  readonly #fetch: typeof fetch

  constructor(deps: ApiKeysDeps) {
    this.#store = deps.store
    this.#masterKey = deps.masterKey
    this.#fetch = deps.fetch ?? fetch
  }

  view(): ApiKeysView {
    return {
      storable: this.#masterKey !== null,
      keys: this.#store.apiKeys().map((row) => ({
        id: row.id,
        provider: row.provider,
        last4: row.last4,
        createdAt: row.createdAt,
        readable: this.#open(row) !== null,
      })),
    }
  }

  add(provider: KeyProvider, input: string): KeyAdded {
    const value = input.trim()
    const message = keyProblem(provider, value)
    if (message) return { ok: false, reason: 'ungueltig', message }
    if (!this.#masterKey) return { ok: false, reason: 'kein_hauptschluessel' }
    const id = randomUUID()
    const added = this.#store.addApiKey({
      id,
      provider,
      payload: seal(this.#masterKey, value, aad(id, provider)),
      last4: value.slice(-4),
      createdAt: new Date().toISOString(),
    })
    return added ? { ok: true } : { ok: false, reason: 'vorhanden' }
  }

  delete(id: string): boolean {
    return this.#store.deleteApiKey(id)
  }

  /** Liest die Modellliste des Anbieters, das kostet keine Tokens. */
  async test(id: string): Promise<KeyTestView['result'] | 'fehlt' | 'nicht_lesbar'> {
    const row = this.#store.apiKeys().find((r) => r.id === id)
    if (!row) return 'fehlt'
    const key = this.#open(row)
    if (key === null) return 'nicht_lesbar'
    const { modelsUrl, headers } = PROVIDERS[row.provider]
    const doFetch = this.#fetch
    try {
      const response = await doFetch(modelsUrl, {
        headers: headers(key),
        // Der Schlüssel geht nie an eine andere Adresse.
        redirect: 'manual',
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      })
      response.body?.cancel().catch(() => {})
      if (response.ok) return 'ok'
      if (response.status === 401 || response.status === 403) return 'abgelehnt'
      return response.status === 429 ? 'limit' : 'unerwartet'
    } catch (error) {
      // Nicht loggen: Der Fehler eines fetch kann Kopfzeilen und damit den Schlüssel nennen.
      return error instanceof Error && error.name === 'TimeoutError'
        ? 'timeout'
        : 'nicht_erreichbar'
    }
  }

  /** Nur für Adapter im Server, nie für eine Antwort. null: keiner da oder nicht lesbar. */
  reveal(provider: KeyProvider): string | null {
    const row = this.#store.apiKeys().find((r) => r.provider === provider)
    return row ? this.#open(row) : null
  }

  #open(row: ApiKeyRow): string | null {
    if (!this.#masterKey) return null
    try {
      return open(this.#masterKey, row.payload, aad(row.id, row.provider))
    } catch {
      return null
    }
  }
}

function aad(id: string, provider: KeyProvider): string {
  return `api_key:${id}:${provider}`
}
