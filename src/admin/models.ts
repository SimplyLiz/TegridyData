/**
 * Welche Modelle der Server benutzt: Admin-Bereich vor Umgebungsvariable vor Standard.
 * Gelesen nur beim Start; Gespeichertes wirkt nach einem Neustart. Vertrag: docs/architecture/admin.md
 */
import { OPENAI_MODELS, type OpenAiModel } from '../embeddings/openai.ts'
import type { Log } from '../log.ts'
import { CLAUDE_MODELS } from '../model/claude.ts'
import type {
  ModelSettingKey,
  ModelSettingView,
  ModelsInput,
  ModelsSavedView,
  ModelsView,
  SettingSource,
} from '../shared/admin.ts'
import type { AdminStore } from '../store/admin.ts'
import type { ApiKeys } from './keys.ts'

/** Kein Sprachmodell: Antworten zeigen nur Fundstellen, die Wissensebene ruht. */
export const OFF = 'off'
export const LANGUAGE_OPTIONS: readonly string[] = [OFF, ...CLAUDE_MODELS]
export const EMBEDDING_OPTIONS: readonly string[] = ['bge-m3', ...OPENAI_MODELS]
export const MODEL_SETTING_KEYS: readonly ModelSettingKey[] = [
  'answerModel',
  'knowledgeModel',
  'embeddings',
]

interface Setting {
  /** Schlüssel in der Tabelle `setting`. */
  db: string
  env: string
  fallback: string
  options: readonly string[]
  /** Die Umgebung kennt kein `off`: Ohne Variable ist Claude ohnehin aus. */
  envOptions: readonly string[]
}

const SETTINGS: Record<ModelSettingKey, Setting> = {
  answerModel: {
    db: 'answer_model',
    env: 'ANCS_ANSWER_MODEL',
    fallback: OFF,
    options: LANGUAGE_OPTIONS,
    envOptions: CLAUDE_MODELS,
  },
  knowledgeModel: {
    db: 'knowledge_model',
    env: 'ANCS_KNOWLEDGE_MODEL',
    fallback: OFF,
    options: LANGUAGE_OPTIONS,
    envOptions: CLAUDE_MODELS,
  },
  embeddings: {
    db: 'embeddings',
    env: 'ANCS_EMBEDDINGS',
    fallback: 'bge-m3',
    options: EMBEDDING_OPTIONS,
    envOptions: EMBEDDING_OPTIONS,
  },
}

export type Env = Record<string, string | undefined>

export interface Resolved {
  value: string
  source: SettingSource
}

export type ResolvedModels = Record<ModelSettingKey, Resolved>

export const isOpenAiEmbedding = (value: string): value is OpenAiModel =>
  (OPENAI_MODELS as readonly string[]).includes(value)

/** Meldung, warum ein gespeicherter Wert beim Start nicht taugt, oder null. */
function savedProblem(key: ModelSettingKey, value: string, masterKey: boolean): string | null {
  if (!SETTINGS[key].options.includes(value)) return 'unbekannter Wert'
  if (key === 'embeddings' && isOpenAiEmbedding(value) && !masterKey) {
    return 'ohne ANCS_MASTER_KEY ist kein OpenAI-Schlüssel lesbar'
  }
  return null
}

/**
 * Ungültiges aus der Umgebung wirft, der Start bricht ab wie bisher. Ungültiges aus der Datenbank
 * wird gemeldet und übergangen: Sonst hinge ein Dienst mit Neustart in einer Schleife.
 */
export function resolveModels(input: {
  saved: Record<string, string>
  env: Env
  masterKey: boolean
  log?: Log
}): ResolvedModels {
  const result = {} as ResolvedModels
  for (const key of MODEL_SETTING_KEYS) {
    const setting = SETTINGS[key]
    let resolved: Resolved = { value: setting.fallback, source: 'default' }
    const fromEnv = input.env[setting.env]
    if (fromEnv) {
      if (!setting.envOptions.includes(fromEnv)) {
        throw new Error(`${setting.env} ist ungültig. Möglich: ${setting.envOptions.join(', ')}`)
      }
      resolved = { value: fromEnv, source: 'env' }
    }
    const saved = input.saved[setting.db]
    if (saved !== undefined) {
      const problem = savedProblem(key, saved, input.masterKey)
      if (problem) {
        input.log?.(
          `Einstellung ${setting.db}=${saved} übergangen (${problem}), es gilt ${resolved.value}`,
        )
      } else resolved = { value: saved, source: 'db' }
    }
    result[key] = resolved
  }
  const { embeddings } = result
  if (embeddings.source === 'env' && isOpenAiEmbedding(embeddings.value) && !input.masterKey) {
    throw new Error(
      `ANCS_EMBEDDINGS=${embeddings.value} braucht ANCS_MASTER_KEY für den OpenAI-Schlüssel`,
    )
  }
  return result
}

export interface ModelSettingsDeps {
  store: AdminStore
  keys: ApiKeys
  env: Env
  /** Womit dieser Prozess gestartet ist. */
  running: ResolvedModels
  /** null: Der Server startet nicht selbst neu, jemand muss es tun. */
  restart: (() => void) | null
}

export type ModelsSaved =
  | { ok: true; view: ModelsSavedView }
  /** `schluessel`: Der passende API-Schlüssel fehlt. */
  | { ok: false; reason: 'ungueltig' | 'schluessel'; message: string }

/** Die Modellwahl im Admin-Bereich. */
export class ModelSettings {
  readonly #deps: ModelSettingsDeps

  constructor(deps: ModelSettingsDeps) {
    this.#deps = deps
  }

  view(): ModelsView {
    const { env, running, restart } = this.#deps
    const next = this.#next()
    const entry = (key: ModelSettingKey): ModelSettingView => ({
      ...next[key],
      running: running[key].value,
      options: [...SETTINGS[key].options],
    })
    return {
      answerModel: entry('answerModel'),
      knowledgeModel: entry('knowledgeModel'),
      embeddings: entry('embeddings'),
      restartPending: MODEL_SETTING_KEYS.some((key) => next[key].value !== running[key].value),
      restartsItself: restart !== null,
      devModel: env.ANCS_DEV_MODEL || null,
    }
  }

  /** Prüft alles, bevor es etwas speichert. */
  save(input: ModelsInput): ModelsSaved {
    for (const key of MODEL_SETTING_KEYS) {
      const value = input[key]
      if (value === undefined || value === null) continue
      if (!SETTINGS[key].options.includes(value)) {
        const message = `Unbekannter Wert. Möglich: ${SETTINGS[key].options.join(', ')}`
        return { ok: false, reason: 'ungueltig', message }
      }
      const message = this.#keyMissing(key, value)
      if (message) return { ok: false, reason: 'schluessel', message }
    }
    const { store, restart } = this.#deps
    for (const key of MODEL_SETTING_KEYS) {
      const value = input[key]
      if (value !== undefined) store.setSetting(SETTINGS[key].db, value)
    }
    const view = this.view()
    const restarting = view.restartPending && restart !== null
    if (restarting) restart()
    return { ok: true, view: { ...view, restarting } }
  }

  #next(): ResolvedModels {
    const { store, keys, env } = this.#deps
    return resolveModels({ saved: store.settings(), env, masterKey: keys.view().storable })
  }

  #keyMissing(key: ModelSettingKey, value: string): string | null {
    const { keys, env } = this.#deps
    if (key === 'embeddings') {
      if (!isOpenAiEmbedding(value)) return null
      if (!keys.view().storable) {
        return 'Auf dem Server fehlt ANCS_MASTER_KEY, ohne ihn ist kein OpenAI-Schlüssel lesbar.'
      }
      if (!keys.reveal('openai')) {
        return 'Für OpenAI-Embeddings fehlt ein lesbarer OpenAI-Schlüssel. Bitte zuerst unter API-Schlüssel hinterlegen.'
      }
      return null
    }
    if (value !== OFF && !keys.reveal('anthropic') && !env.ANTHROPIC_API_KEY) {
      return 'Für Claude fehlt ein lesbarer Anthropic-Schlüssel. Bitte zuerst unter API-Schlüssel hinterlegen.'
    }
    return null
  }
}
