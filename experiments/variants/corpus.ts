/** Alle Dokumente eines Teils in einem echten Notebook, importiert wie in der App. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Split } from '../../evals/load.ts'
import type { EvalCase } from '../../evals/schema.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import { mdExtractor } from '../../src/extract/md.ts'
import { txtExtractor } from '../../src/extract/txt.ts'
import { ImportQueue } from '../../src/import/queue.ts'
import { hashBytes, originalFiles } from '../../src/store/files.ts'
import { type Snapshot, Store } from '../../src/store/store.ts'
import { describeError, documentTitles } from './format.ts'

export interface Corpus {
  store: Store
  notebookId: string
  embedder: Embedder
  snapshot(): Snapshot
  /** Dokumenttext-ID → Pfad wie in den Fällen. */
  documentOf(documentTextId: string): string
  /** Wählt die Dokumente des Falls ab, solange `work` läuft. Nie zwei Fälle gleichzeitig. */
  forCase<T>(c: EvalCase, work: () => Promise<T>): Promise<T>
  /** Schließt die Datenbank und entfernt den temporären Ordner. */
  close(): void
}

export async function prepareCorpus(split: Split, embedder: Embedder): Promise<Corpus> {
  const dir = mkdtempSync(join(tmpdir(), 'everlast-messung-'))
  let store: Store | undefined
  const close = () => {
    store?.close()
    rmSync(dir, { recursive: true, force: true })
  }
  try {
    store = new Store(join(dir, 'everlast.db'))
    return await importAll(split, embedder, store, dir, close)
  } catch (error) {
    close()
    throw error
  }
}

async function importAll(
  split: Split,
  embedder: Embedder,
  store: Store,
  dir: string,
  close: () => void,
): Promise<Corpus> {
  const files = originalFiles(join(dir, 'originals'))
  const problems: string[] = []
  const imports = new ImportQueue({
    store,
    files,
    extractors: [txtExtractor, mdExtractor],
    embedder,
    log: (message, error) => {
      problems.push(error === undefined ? message : `${message}: ${describeError(error)}`)
    },
  })
  const notebookId = store.createNotebook('Messung').id
  const titles = documentTitles(split)
  const versions = new Map<string, string>()
  for (const [path, text] of [...split.documents].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const title = titles.get(path)
    if (!title) throw new Error(`${path}: kein Titel in der Falldatei`)
    const bytes = new TextEncoder().encode(text)
    const hash = hashBytes(bytes)
    files.write(hash, bytes)
    const result = store.registerVersion({
      notebookId,
      sourceId: null,
      title,
      fileName: basename(path),
      kind: path.endsWith('.md') ? 'md' : 'txt',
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

  const select = (paths: string[], selected: boolean) => {
    for (const path of paths) {
      const version = store.version(versions.get(path) ?? '')
      if (!version) throw new Error(`${path}: abgewähltes Dokument fehlt`)
      store.setSelected(version, selected)
    }
  }
  return {
    store,
    notebookId,
    embedder,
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
