import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { Answers } from '../answer/answers.ts'
import { passagesOnlyModel } from '../answer/passages-only.ts'
import { ollamaEmbedder } from '../embeddings/ollama.ts'
import { docxExtractor } from '../extract/docx.ts'
import { isolated } from '../extract/isolated.ts'
import { mdExtractor } from '../extract/md.ts'
import { pdfExtractor } from '../extract/pdf.ts'
import { txtExtractor } from '../extract/txt.ts'
import { ImportQueue } from '../import/queue.ts'
import { consoleLog as log } from '../log.ts'
import { originalFiles } from '../store/files.ts'
import { Store } from '../store/store.ts'
import { createApp } from './app.ts'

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
const port = Number(env.PORT || 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) exitWith(`PORT ist ungültig: ${env.PORT}`)
const hostname = env.HOST || '127.0.0.1'
const dataDir = resolve(env.EVERLAST_DATA_DIR || 'data')

mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const store = new Store(join(dataDir, 'everlast.db'))
const files = originalFiles(join(dataDir, 'originals'))
const embedder = ollamaEmbedder(env.OLLAMA_URL ? { baseUrl: env.OLLAMA_URL } : {})
const extractors = [
  txtExtractor,
  mdExtractor,
  isolated(docxExtractor, new URL('../extract/docx.ts', import.meta.url), 'docxExtractor'),
  isolated(pdfExtractor, new URL('../extract/pdf.ts', import.meta.url), 'pdfExtractor'),
]
const imports = new ImportQueue({ store, files, extractors, embedder, log })
const answers = new Answers({ store, embedder, model: passagesOnlyModel, log })
const app = createApp({
  store,
  files,
  imports,
  answers,
  kinds: extractors.map((e) => e.kind),
  passwordHash,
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
  log(`Everlast läuft auf http://${hostname}:${port}, Daten in ${dataDir}`)
}) as Server
server.on('error', (error) => exitWith(`Server kann nicht starten: ${error.message}`))

let stopping = false
async function shutdown(signal: string): Promise<void> {
  if (stopping) process.exit(1)
  stopping = true
  log(`${signal}: Server wird beendet`)
  const closed = new Promise<void>((done) => server.close(() => done()))
  imports.stop()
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
