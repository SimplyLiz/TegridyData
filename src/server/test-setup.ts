/** Gemeinsamer Aufbau für Tests: Datenbank im Speicher, Originale im Temp-Ordner, kein Netz. */
import type { KeyObject } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import { ApiKeys } from '../admin/keys.ts'
import { type Env, ModelSettings, resolveModels } from '../admin/models.ts'
import { Answers } from '../answer/answers.ts'
import type { AnswerEvent, AnswerModel } from '../answer/model.ts'
import { passagesOnlyModel } from '../answer/passages-only.ts'
import { KnowledgeQueue } from '../claims/queue.ts'
import type { Embedder } from '../embeddings/embedder.ts'
import type { Extractor } from '../extract/extract.ts'
import { txtExtractor } from '../extract/txt.ts'
import { ImportQueue } from '../import/queue.ts'
import type { StructuredModel } from '../model/structured.ts'
import type { ChatView, DataFlow } from '../shared/api.ts'
import { hashBytes, originalFiles } from '../store/files.ts'
import { Store, type User } from '../store/store.ts'
import { NO_PASSWORD } from './password.ts'

/** Gleiche Wörter, ähnliche Vektoren. `before` läuft vor jedem Aufruf und darf werfen oder warten. */
export function fakeEmbedder(
  options: { model?: string; before?: (texts: string[]) => unknown } = {},
): Embedder & { calls: string[][] } {
  const calls: string[][] = []
  return {
    model: options.model ?? 'fake',
    calls,
    async embed(texts) {
      calls.push(texts)
      await options.before?.(texts)
      return texts.map((text) => {
        const vector = new Float32Array(64)
        for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
          let h = 7
          for (const char of word) h = (h * 31 + (char.codePointAt(0) ?? 0)) % 64
          vector[h] = (vector[h] ?? 0) + 1
        }
        return vector
      })
    },
  }
}

/** Modell, das feste Ereignisse abspielt; Funktionen laufen dazwischen und dürfen warten oder werfen. */
export function scriptedModel(
  script: (AnswerEvent | ((signal: AbortSignal) => unknown))[],
): AnswerModel & { requests: Parameters<AnswerModel['answer']>[0][] } {
  const requests: Parameters<AnswerModel['answer']>[0][] = []
  return {
    name: 'test',
    requests,
    async *answer(request, signal) {
      requests.push(request)
      for (const step of script) {
        if (typeof step === 'function') await step(signal)
        else yield step
      }
    },
  }
}

export function setup(
  options: {
    embedder?: Embedder
    model?: AnswerModel
    /** Wie `Answers`: Ist ein Modell zum Erschließen eingerichtet? */
    knowledge?: boolean
    /** Ohne Angabe wird nichts erschlossen. */
    knowledgeModel?: StructuredModel
    extractors?: Extractor[]
    dir?: string
    dbPath?: string
    /** Für die Anmeldung über HTTP. Ohne Angabe kann sich niemand anmelden. */
    passwordHash?: string
    /** Ohne Angabe ist das Konto Admin. */
    admin?: boolean
    masterKey?: KeyObject
    /** Für den Schlüsseltest. Ohne Angabe scheitert er, statt ins Netz zu gehen. */
    fetch?: typeof fetch
    /** Umgebung für die Modellwahl, ohne Angabe leer. */
    env?: Env
    /** Neustart nach dem Speichern der Modelle; ohne Angabe startet der Server nicht selbst neu. */
    restart?: () => void
  } = {},
) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'ancs-'))
  const store = new Store(options.dbPath ?? ':memory:')
  onTestFinished(() => {
    try {
      store.close()
    } catch {
      // schon im Test geschlossen
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const logs: string[] = []
  const log = (message: string, error?: unknown) => {
    logs.push(error === undefined ? message : `${message}: ${error}`)
  }
  const files = originalFiles(join(dir, 'originals'))
  const embedder = options.embedder ?? fakeEmbedder()
  const extractors = options.extractors ?? [txtExtractor]
  const answers = new Answers({
    store,
    embedder,
    model: options.model ?? passagesOnlyModel,
    log,
    knowledge: options.knowledge ?? options.knowledgeModel !== undefined,
  })
  const knowledge = options.knowledgeModel
    ? new KnowledgeQueue({
        store,
        model: options.knowledgeModel,
        embeddingModel: embedder.model,
        waitForQuiet: (signal) => answers.quiet(signal),
        log,
      })
    : null
  const imports = new ImportQueue({
    store,
    files,
    extractors,
    embedder,
    log,
    onSearchable: (versionId) => knowledge?.enqueue(versionId),
  })
  const keys = new ApiKeys({
    store: store.admin,
    masterKey: options.masterKey ?? null,
    fetch: options.fetch ?? (() => Promise.reject(new Error('kein Netz im Test'))),
  })
  const modelEnv = options.env ?? {}
  const admin = {
    keys,
    models: new ModelSettings({
      store: store.admin,
      keys,
      env: modelEnv,
      running: resolveModels({
        saved: {},
        env: modelEnv,
        masterKey: options.masterKey !== undefined,
      }),
      restart: options.restart ?? null,
    }),
  }
  const user =
    store.userByName('lisa') ??
    (store.createUser({
      name: 'lisa',
      passwordHash: options.passwordHash ?? NO_PASSWORD,
      admin: options.admin ?? true,
    }) as User)
  const notebookId = store.notebooksOf(user.id)[0]?.id as string
  const chat = store.chats(notebookId)[0] as ChatView

  /** Registriert eine Textdatei, ohne den Import zu starten. Gibt die Fassungs-ID zurück. */
  function register(fileName: string, text: string, sourceId: string | null = null): string {
    const bytes = new TextEncoder().encode(text)
    const hash = hashBytes(bytes)
    files.write(hash, bytes)
    const result = store.registerVersion({
      notebookId,
      sourceId,
      title: fileName.replace(/\.[^.]+$/, ''),
      fileName,
      kind: 'txt',
      hash,
    })
    if (!result.ok) throw new Error(result.reason)
    return result.versionId
  }
  async function importText(fileName: string, text: string, sourceId: string | null = null) {
    const versionId = register(fileName, text, sourceId)
    imports.wake(notebookId)
    await imports.idle()
    return versionId
  }
  const notebook = () => {
    const view = store.notebook(notebookId)
    if (!view) throw new Error('Notebook fehlt')
    return view
  }
  const versionView = (id: string) => {
    const view = notebook()
      .sources.flatMap((s) => s.versions)
      .find((v) => v.id === id)
    if (!view) throw new Error('Fassung fehlt')
    return view
  }
  return {
    dir,
    store,
    files,
    embedder,
    extractors,
    imports,
    answers,
    knowledge,
    admin,
    dataFlow: { search: 'openai', answers: 'anthropic', knowledge: null } as DataFlow,
    user,
    notebookId,
    chat,
    logs,
    log,
    register,
    importText,
    notebook,
    versionView,
  }
}
