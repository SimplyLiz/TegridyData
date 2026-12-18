import type { KeyObject } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { Server } from 'node:http'
import { join, resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { ACCOUNT_LIMIT_USD, Budget, budgetPath, usd } from '../admin/budget.ts'
import { parseMasterKey } from '../admin/crypto.ts'
import { ApiKeys } from '../admin/keys.ts'
import {
  isOpenAiEmbedding,
  ModelSettings,
  type Resolved,
  type ResolvedModels,
  resolveModels,
} from '../admin/models.ts'
import { usageRecorder } from '../admin/usage.ts'
import { Answers } from '../answer/answers.ts'
import { claudeAnswerModel } from '../answer/claude.ts'
import { openAiCompatibleModel } from '../answer/openai-compatible.ts'
import { passagesOnlyModel } from '../answer/passages-only.ts'
import { KnowledgeQueue } from '../claims/queue.ts'
import { ollamaEmbedder } from '../embeddings/ollama.ts'
import { openAiEmbedder } from '../embeddings/openai.ts'
import { docxExtractor } from '../extract/docx.ts'
import { isolated } from '../extract/isolated.ts'
import { mdExtractor } from '../extract/md.ts'
import { pdfExtractor } from '../extract/pdf.ts'
import { txtExtractor } from '../extract/txt.ts'
import { ImportQueue } from '../import/queue.ts'
import { consoleLog as log } from '../log.ts'
import { isClaudeModel } from '../model/claude.ts'
import { claudeStructuredModel } from '../model/claude-structured.ts'
import { openAiStructuredModel } from '../model/structured.ts'
import { originalFiles } from '../store/files.ts'
import { Store } from '../store/store.ts'
import { createApp } from './app.ts'
import { operatorFrom } from './legal.ts'
import { askStart, demoDataDir, type Start, startFrom } from './start.ts'

const SHUTDOWN_MS = 5000
/** Zeit für die Antwort auf das Speichern, bevor der Server sich beendet. */
const RESTART_DELAY_MS = 200

function exitWith(message: string): never {
  console.error(message)
  process.exit(1)
}

const env = process.env
let masterKey: KeyObject | null = null
try {
  if (env.ANCS_MASTER_KEY) masterKey = parseMasterKey(env.ANCS_MASTER_KEY)
} catch (error) {
  exitWith((error as Error).message)
}
const port = Number(env.PORT || 4173)
if (!Number.isInteger(port) || port < 1 || port > 65535) exitWith(`PORT ist ungültig: ${env.PORT}`)
const hostname = env.HOST || '127.0.0.1'
const ownDataDir = resolve(env.ANCS_DATA_DIR || 'data')
let start: Start | null
try {
  start = startFrom(process.argv.slice(2), env.ANCS_START)
} catch (error) {
  exitWith((error as Error).message)
}
// Ohne Terminal, etwa als Dienst, gibt es niemanden zu fragen.
if (!start && process.stdin.isTTY && process.stdout.isTTY) start = await askStart(ownDataDir)
const dataDir = start === 'demo' ? demoDataDir(ownDataDir) : ownDataDir

mkdirSync(dataDir, { recursive: true, mode: 0o700 })
const store = new Store(join(dataDir, 'ancs.db'))
const files = originalFiles(join(dataDir, 'originals'))
const keys = new ApiKeys({ store: store.admin, masterKey })
// Admin-Bereich vor Umgebung vor Standard; Gespeichertes wirkt erst beim nächsten Start.
let running: ResolvedModels
try {
  running = resolveModels({
    saved: store.admin.settings(),
    env,
    masterKey: masterKey !== null,
    log,
  })
} catch (error) {
  exitWith((error as Error).message)
}
const embeddings = running.embeddings.value
log(
  `Modelle: Antworten ${running.answerModel.value} (${running.answerModel.source}), Wissensebene ${running.knowledgeModel.value} (${running.knowledgeModel.source}), Embeddings ${embeddings} (${running.embeddings.source})`,
)
const openAiModel = isOpenAiEmbedding(embeddings) ? embeddings : undefined
const recordUsage = usageRecorder(store.admin, log)
/** Eine Kostenbremse für alles Bezahlte, erst geöffnet, wenn etwas Bezahltes eingestellt ist. */
let paid: Budget | undefined
const paidBudget = (): Budget =>
  (paid ??= new Budget({
    path: budgetPath(),
    accountLimitUsd: ACCOUNT_LIMIT_USD,
    run: env.ANCS_CLAUDE_RUN || `server ${new Date().toISOString()}`,
  }))
const embedder = openAiModel
  ? openAiEmbedder({
      model: openAiModel,
      apiKey: () => keys.reveal('openai'),
      recordUsage,
      budget: paidBudget(),
    })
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
const devModel = env.ANCS_DEV_MODEL
if (devModel && !env.LISAPC_API_KEY) {
  exitWith('ANCS_DEV_MODEL braucht LISAPC_API_KEY, siehe docs/architecture/phase-2.md')
}
// Nur zum Entwickeln: ein Modell auf LisaPC für alles, wofür Claude nicht eingestellt ist.
const endpoint = devModel && {
  baseUrl: env.LISAPC_URL || 'https://lisa-linux.local:8080/v1',
  apiKey: env.LISAPC_API_KEY ?? '',
  model: devModel,
  recordUsage,
}
/** Claude kostet Geld und ist deshalb nur an, wenn es ausdrücklich eingestellt ist. */
const claudeModel = ({ value }: Resolved) => (isClaudeModel(value) ? value : null)
const claudeAnswers = claudeModel(running.answerModel)
const claudeKnowledge = claudeModel(running.knowledgeModel)
// Das Entwicklungsmodell springt nur ein, wo weder Admin noch Umgebung etwas gewählt haben.
const answerEndpoint = running.answerModel.source === 'default' ? endpoint : null
const knowledgeEndpoint = running.knowledgeModel.source === 'default' ? endpoint : null
const claude = (claudeAnswers || claudeKnowledge) && {
  apiKey: () => keys.reveal('anthropic') ?? (env.ANTHROPIC_API_KEY || null),
  budget: paidBudget(),
  recordUsage,
  log,
}
if (claude) {
  const { budget } = claude
  log(
    `Claude ist an: Antworten ${claudeAnswers ?? 'nein'}, Wissensebene ${claudeKnowledge ?? 'nein'}; verbraucht ${usd(budget.spentUsd())} von ${usd(budget.limitUsd)}`,
  )
  if (!claude.apiKey()) log('Kein lesbarer Anthropic-Schlüssel: Aufrufe an Claude scheitern')
}
const knowledgeModel =
  claude && claudeKnowledge
    ? claudeStructuredModel({ ...claude, useCase: 'wissen', model: claudeKnowledge })
    : knowledgeEndpoint
      ? openAiStructuredModel(knowledgeEndpoint)
      : null
const model =
  claude && claudeAnswers
    ? claudeAnswerModel({ ...claude, useCase: 'antworten', model: claudeAnswers })
    : answerEndpoint
      ? openAiCompatibleModel(answerEndpoint)
      : passagesOnlyModel
const answers = new Answers({ store, embedder, model, log, knowledge: knowledgeModel !== null })
// Ohne Modell wird nichts erschlossen; Dokumente, Suche und Antworten gehen trotzdem.
const knowledge = knowledgeModel
  ? new KnowledgeQueue({
      store,
      model: knowledgeModel,
      paid: claudeKnowledge !== null,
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
const { operator, missing: missingOperator } = operatorFrom(env)
const LOOPBACK = ['127.0.0.1', 'localhost', '::1', '[::1]']
if (!operator && !LOOPBACK.includes(hostname)) {
  log(
    `Impressum und Datenschutz ohne Betreiberangaben, es fehlt: ${missingOperator.join(', ')}. Die Seiten sagen das offen.`,
  )
}
const app = createApp({
  store,
  operator,
  files,
  imports,
  answers,
  knowledge,
  kinds: extractors.map((e) => e.kind),
  admin: {
    keys,
    models: new ModelSettings({
      store: store.admin,
      keys,
      env,
      running,
      // Ein Dienst mit Neustart (Docker `restart: unless-stopped`, systemd) holt den Server zurück.
      restart:
        env.ANCS_RESTART_ON_SETTINGS === '1'
          ? () => setTimeout(() => void shutdown('Neue Modellwahl'), RESTART_DELAY_MS)
          : null,
    }),
  },
  dataFlow: {
    search: openAiModel ? 'openai' : 'eigen',
    answers: claudeAnswers ? 'anthropic' : answerEndpoint ? 'eigen' : null,
    knowledge: claudeKnowledge ? 'anthropic' : knowledgeEndpoint ? 'eigen' : null,
  },
  secureCookie: env.ANCS_INSECURE_COOKIE !== '1',
  trustProxy: env.ANCS_TRUST_PROXY === '1',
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
    `TegridyData läuft auf http://${hostname}:${port}, Daten in ${dataDir}, Embeddings: ${embedder.model}`,
  )
  if (store.users().length === 0) {
    const demo = start === 'demo' ? ' --demo' : ''
    log(`Noch kein Konto. Anlegen mit: pnpm konto anlegen <Name> --admin${demo}`)
  }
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
