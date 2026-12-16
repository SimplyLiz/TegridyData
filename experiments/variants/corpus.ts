/** Alle Dokumente eines Teils in einem echten Notebook, importiert wie in der App. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { Split } from '../../evals/load.ts'
import type { EvalCase } from '../../evals/schema.ts'
import { KnowledgeQueue } from '../../src/claims/queue.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import { docxExtractor } from '../../src/extract/docx.ts'
import { mdExtractor } from '../../src/extract/md.ts'
import { pdfExtractor } from '../../src/extract/pdf.ts'
import { txtExtractor } from '../../src/extract/txt.ts'
import { ImportQueue } from '../../src/import/queue.ts'
import type { StructuredModel } from '../../src/model/structured.ts'
import type { FileKind } from '../../src/shared/api.ts'
import { hashBytes, originalFiles } from '../../src/store/files.ts'
import { type Snapshot, Store } from '../../src/store/store.ts'
import { describeError, documentTitles } from './format.ts'

export interface Corpus {
  store: Store
  notebookId: string
  embedder: Embedder
  /** Sind die Dokumente erschlossen und abgeglichen? Nötig für C und D. */
  hasKnowledge: boolean
  snapshot(): Snapshot
  /** Dokumenttext-ID → Pfad wie in den Fällen. */
  documentOf(documentTextId: string): string
  /** Wählt die Dokumente des Falls ab, solange `work` läuft. Nie zwei Fälle gleichzeitig. */
  forCase<T>(c: EvalCase, work: () => Promise<T>): Promise<T>
  /** Schließt die Datenbank. Der Ordner bleibt nur mit `KnowledgeOptions`. */
  close(): void
}

export interface KnowledgeOptions {
  model: StructuredModel
  /**
   * Bleibt erhalten: Beim Fortsetzen gilt derselbe Wissensstand, statt ihn neu und womöglich anders
   * zu erschließen. Die Datenbank darin nennt auch Tokens und Dauer je Dokument.
   */
  dir: string
  signal: AbortSignal
  log: (message: string) => void
}

/** Liegt erst im Ordner, wenn alle Dokumente importiert sind. */
const STAND = 'corpus.json'

export async function prepareCorpus(
  split: Split,
  embedder: Embedder,
  knowledge?: KnowledgeOptions,
  /** Originaldateien, wenn `split.documents` nur ihren extrahierten Text enthält, also bei PDF und DOCX. */
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<Corpus> {
  const dir = knowledge?.dir ?? mkdtempSync(join(tmpdir(), 'ancs-messung-'))
  if (knowledge) {
    if (!existsSync(join(dir, STAND))) rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
  }
  let store: Store | undefined
  const close = () => {
    store?.close()
    if (!knowledge) rmSync(dir, { recursive: true, force: true })
  }
  try {
    store = new Store(join(dir, 'ancs.db'))
    const corpus = await importAll(
      split,
      embedder,
      store,
      dir,
      close,
      knowledge !== undefined,
      originals,
    )
    if (knowledge) await extractAll(corpus, knowledge)
    return corpus
  } catch (error) {
    close()
    throw error
  }
}

function kindOf(path: string): FileKind {
  const kind = extname(path).slice(1)
  if (kind === 'md' || kind === 'txt' || kind === 'pdf' || kind === 'docx') return kind
  throw new Error(`${path}: unbekanntes Format`)
}

async function importAll(
  split: Split,
  embedder: Embedder,
  store: Store,
  dir: string,
  close: () => void,
  hasKnowledge: boolean,
  originals?: ReadonlyMap<string, Uint8Array>,
): Promise<Corpus> {
  const files = originalFiles(join(dir, 'originals'))
  const problems: string[] = []
  const imports = new ImportQueue({
    store,
    files,
    extractors: [txtExtractor, mdExtractor, pdfExtractor, docxExtractor],
    embedder,
    log: (message, error) => {
      problems.push(error === undefined ? message : `${message}: ${describeError(error)}`)
    },
  })
  const stand = join(dir, STAND)
  const before = existsSync(stand)
    ? (JSON.parse(readFileSync(stand, 'utf8')) as {
        notebookId: string
        versions: [string, string][]
      })
    : null
  const notebookId = before?.notebookId ?? store.createNotebook('Messung', null).id
  const titles = documentTitles(split)
  const versions = new Map(before?.versions)
  for (const [path, text] of [...split.documents].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (versions.has(path)) continue
    const title = titles.get(path)
    if (!title) throw new Error(`${path}: kein Titel in der Falldatei`)
    const bytes = originals?.get(path) ?? new TextEncoder().encode(text)
    const hash = hashBytes(bytes)
    files.write(hash, bytes)
    const result = store.registerVersion({
      notebookId,
      sourceId: null,
      title,
      fileName: basename(path),
      kind: kindOf(path),
      hash,
    })
    if (!result.ok) throw new Error(`${path}: nicht registriert (${result.reason})`)
    versions.set(path, result.versionId)
  }
  imports.wake(notebookId)
  await imports.idle()

  const documents = new Map<string, string>()
  for (const [path, id] of versions) {
    if (store.version(id)?.status !== 'durchsuchbar') {
      throw new Error(`${path}: Import gescheitert. ${problems.join('; ')}`)
    }
    const extracted = store.textOfVersion(id)
    // Die Belegstellen der Fälle zählen Zeichen in evals/documents.
    if (!extracted || extracted.text !== split.documents.get(path)) {
      throw new Error(`${path}: Der extrahierte Text weicht vom Original ab`)
    }
    documents.set(extracted.id, path)
  }

  if (hasKnowledge) writeFileSync(stand, JSON.stringify({ notebookId, versions: [...versions] }))

  const select = (paths: string[], selected: boolean) => {
    for (const path of paths) {
      const version = store.version(versions.get(path) ?? '')
      if (!version) throw new Error(`${path}: abgewähltes Dokument fehlt`)
      store.setSelected(version, selected)
    }
  }
  // Ein Absturz mitten in einem Fall lässt dessen Abwahl stehen.
  select([...versions.keys()], true)
  return {
    store,
    notebookId,
    embedder,
    hasKnowledge,
    snapshot: () => store.snapshot(notebookId, embedder.model),
    documentOf(id) {
      const path = documents.get(id)
      if (path === undefined) throw new Error(`Unbekannter Dokumenttext ${id}`)
      return path
    },
    async forCase(c, work) {
      try {
        select(c.deselected, false)
        return await work()
      } finally {
        select([...versions.keys()], true)
      }
    },
    close,
  }
}

/**
 * Erschließt und vergleicht wie die App. Gescheiterte Dokumente kommen am Ende noch einmal dran:
 * Dann sind mehr Dokumente erschlossen, und das Modell bekommt oft andere Kandidaten. Das geht so
 * lange weiter, wie eine Runde etwas fertig bekommt. Fehlt danach eines, gibt es keine Messung.
 */
async function extractAll(
  { store, notebookId, embedder }: Corpus,
  { model, signal, log }: KnowledgeOptions,
): Promise<void> {
  const { claims } = store
  const versionIds = claims.searchableVersions()
  const runs = () => claims.latestRuns(notebookId)
  const finished = () => runs().filter((r) => r.status === 'fertig').length
  const titleOf = (versionId: string) => store.version(versionId)?.title ?? versionId
  // Die Warteschlange nennt nur die ID des Laufs.
  const named = (message: string) => {
    const run = runs().find((r) => message.includes(r.id))
    return run ? message.replace(`Lauf ${run.id}`, `„${titleOf(run.versionId)}“`) : message
  }
  let reported = -1
  const queue = new KnowledgeQueue({
    store,
    model: {
      name: model.name,
      generate(request, requestSignal) {
        const done = finished()
        if (done !== reported) {
          reported = done
          const failed = runs().filter((r) => r.status === 'fehler').length
          log(
            `Wissen: ${done} von ${versionIds.length} Dokumenten fertig${failed > 0 ? `, ${failed} gescheitert` : ''}`,
          )
        }
        return model.generate(request, requestSignal)
      },
    },
    embeddingModel: embedder.model,
    waitForQuiet: async () => {},
    log: (message, error) =>
      log(error === undefined ? named(message) : `${named(message)}: ${describeError(error)}`),
  })
  const stop = () => queue.stop()
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  try {
    const unfinished = () => versionIds.filter((id) => claims.latestRun(id)?.status !== 'fertig')
    // Vor `resume`, das sonst nur Offenes und Fehlendes angeht.
    for (const id of versionIds) queue.retry(id)
    queue.resume()
    await queue.idle()
    let open = unfinished()
    for (let before = Infinity; !signal.aborted && open.length > 0 && open.length < before; ) {
      before = open.length
      log(`Wissen: neuer Versuch für ${open.map((id) => `„${titleOf(id)}“`).join(', ')}`)
      for (const id of open) queue.retry(id)
      await queue.idle()
      open = unfinished()
    }
    signal.throwIfAborted()
    if (open.length > 0) {
      const reasons = open.map((id) => `${titleOf(id)}: ${claims.latestRun(id)?.error}`)
      throw new Error(`${open.length} Dokumente nicht erschlossen. ${reasons.join('; ')}`)
    }
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
