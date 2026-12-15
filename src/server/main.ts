import type { KeyObject } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { parseMasterKey } from '../admin/crypto.ts'
import { ApiKeys } from '../admin/keys.ts'
import { usageRecorder } from '../admin/usage.ts'
import { Answers } from '../answer/answers.ts'
import { openAiCompatibleModel } from '../answer/openai-compatible.ts'
import { passagesOnlyModel } from '../answer/passages-only.ts'
import { KnowledgeQueue } from '../claims/queue.ts'
import { ollamaEmbedder } from '../embeddings/ollama.ts'
import { OPENAI_MODELS, openAiEmbedder } from '../embeddings/openai.ts'
import { docxExtractor } from '../extract/docx.ts'
import { isolated } from '../extract/isolated.ts'
import { mdExtractor } from '../extract/md.ts'
import { pdfExtractor } from '../extract/pdf.ts'
import { txtExtractor } from '../extract/txt.ts'
import { ImportQueue } from '../import/queue.ts'
import { consoleLog as log } from '../log.ts'
import { openAiStructuredModel } from '../model/structured.ts'
import { originalFiles } from '../store/files.ts'
import { Store } from '../store/store.ts'
import { createApp } from './app.ts'
import { passwordCheck } from './password.ts'

const SHUTDOWN_MS = 5000

function exitWith(message: string): never {
  console.error(message)
  process.exit(1)
}

const env = process.env
const passwordHash = env.EVERLAST_PASSWORD_HASH
if (!passwordHash) {
  exitWith('EVERLAST_PASSWORD_HASH fehlt. Hash erzeugen mit: pnpm passwort')
}
const adminPasswordHash = env.EVERLAST_ADMIN_PASSWORD_HASH || null
if (adminPasswordHash) {
  try {
    passwordCheck(adminPasswordHash)
  } catch (error) {
    exitWith(`EVERLAST_ADMIN_PASSWORD_HASH: ${(error as Error).message}`)
  }
}
let masterKey: KeyObject | null = null
try {
  if (env.EVERLAST_MASTER_KEY) masterKey = parseMasterKey(env.EVERLAST_MASTER_KEY)
} catch (error) {
  exitWith((error as Error).message)
}
const embeddings = env.EVERLAST_EMBEDDINGS || 'bge-m3'
const openAiModel = OPENAI_MODELS.find((model) => model === embeddings)
if (!openAiModel && embeddings !== 'bge-m3') {
  exitWith(`EVERLAST_EMBEDDINGS ist ungültig. Möglich: bge-m3, ${OPENAI_MODELS.join(', ')}`)
}
if (openAiModel && !masterKey) {
  exitWith(
    `EVERLAST_EMBEDDINGS=${openAiModel} braucht EVERLAST_MASTER_KEY für den OpenAI-Schlüssel`,
  )
}
const port = Number(env.PORT || 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) exitWith(`PORT ist ungültig: ${env.PORT}`)
const hostname = env.HOST || '127.0.0.1'
const dataDir = resolve(env.EVERLAST_DATA_DIR || 'data')

mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const store = new Store(join(dataDir, 'everlast.db'))
const files = originalFiles(join(dataDir, 'originals'))
const keys = new ApiKeys({ store: store.admin, masterKey })
const recordUsage = usageRecorder(store.admin, log)
const embedder = openAiModel
  ? openAiEmbedder({ model: openAiModel, apiKey: () => keys.reveal('openai'), recordUsage })
  : ollamaEmbedder({ ...(env.OLLAMA_URL && { baseUrl: env.OLLAMA_URL }), recordUsage })
if (openAiModel && !keys.reveal('openai')) {
  log('Kein lesbarer OpenAI-Schlüssel: Importe scheitern, bis er im Admin-Bereich hinterlegt ist')
}
const extractors = [
  txtExtractor,
  mdExtractor,
  isolated(docxExtractor, new URL('../extract/docx.ts', import.meta.url), 'docxExtractor'),
  isolated(pdfExtractor, new URL('../extract/pdf.ts', import.meta.url), 'pdfExtractor'),
]
// Nur zum Entwickeln, bis Claude angebunden ist: ein Modell auf LisaPC statt der wörtlichen Passagen.
const devModel = env.EVERLAST_DEV_MODEL
if (devModel && !env.LISAPC_API_KEY) {
  exitWith('EVERLAST_DEV_MODEL braucht LISAPC_API_KEY, siehe docs/architecture/phase-2.md')
}
const endpoint = devModel && {
  baseUrl: env.LISAPC_URL || 'https://lisa-linux.local:8080/v1',
  apiKey: env.LISAPC_API_KEY ?? '',
  model: devModel,
}
const model = endpoint
  ? openAiCompatibleModel({ ...endpoint, recordUsage: usageRecorder(store.admin, log) })
  : passagesOnlyModel
const answers = new Answers({ store, embedder, model, log, knowledge: Boolean(endpoint) })
// Ohne Entwicklungsmodell wird nichts erschlossen; Dokumente, Suche und Antworten gehen trotzdem.
const knowledge = endpoint
  ? new KnowledgeQueue({
      store,
      model: openAiStructuredModel(endpoint),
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
const app = createApp({
  store,
  files,
  imports,
  answers,
  knowledge,
  kinds: extractors.map((e) => e.kind),
  passwordHash,
  admin: {
    passwordHash: adminPasswordHash,
    keys,
  },
  secureCookie: env.EVERLAST_INSECURE_COOKIE !== '1',
  trustProxy: env.EVERLAST_TRUST_PROXY === '1',
  webRoot: resolve(import.meta.dirname, '../../web/dist'),
  log,
})

const server = serve({ fetch: app.fetch, port, hostname }, () => {
  // Erst wenn der Port uns gehört: Ein versehentlicher zweiter Start ändert so keine Daten.
  files.removeExcept(store.usedHashes())
  answers.recover()
  imports.resume()
  knowledge?.resume()
  log(
    `Everlast läuft auf http://${hostname}:${port}, Daten in ${dataDir}, Embeddings: ${embedder.model}`,
  )
}) as Server
server.on('error', (error) => exitWith(`Server kann nicht starten: ${error.message}`))

let stopping = false
async function shutdown(signal: string): Promise<void> {
  if (stopping) process.exit(1)
  stopping = true
  log(`${signal}: Server wird beendet`)
  const closed = new Promise<void>((done) => server.close(() => done()))
  imports.stop()
  knowledge?.stop()
  const timer = setTimeout(() => server.closeAllConnections(), SHUTDOWN_MS)
  await answers.stop()
  await closed
  clearTimeout(timer)
  store.close()
  // Ein laufender Einbettungsaufruf hielte den Prozess sonst offen; er schreibt nichts mehr.
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
