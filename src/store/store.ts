import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { ExtractedText } from '../extract/extract.ts'
import type { Candidate, Similar } from '../import/similar.ts'
import { searchInput } from '../passages/input.ts'
import { indexText, matchQuery } from '../search/keywords.ts'
import { numberedFirst } from '../search/section-numbers.ts'
import type {
  AnswerSegment,
  AnswerStatus,
  AnswerView,
  ChatView,
  CitationView,
  DocumentTextView,
  FileKind,
  ImportStatus,
  ImportStep,
  NotebookView,
  PageSize,
  SearchStatus,
  SourceView,
  TextBox,
  VersionSuggestion,
  VersionView,
} from '../shared/api.ts'
import { AdminStore } from './admin.ts'
import { type AnswerTrace, ClaimStore } from './claims.ts'
import { copyNotebookRows } from './copy.ts'
import { MIGRATIONS } from './schema.ts'
import { titleOfVersion, VERSION_TITLE } from './title.ts'
import { transaction } from './transaction.ts'

export interface VersionRow {
  id: string
  sourceId: string
  notebookId: string
  title: string
  hash: string
  fileName: string
  kind: FileKind
  step: ImportStep
  status: ImportStatus
  published: boolean
}

export interface NewPassage {
  start: number
  end: number
  page: number | null
  headings: string[]
  hash: string
}

export interface StoredPassage {
  id: string
  documentTextId: string
  title: string
  kind: FileKind
  start: number
  end: number
  page: number | null
  headings: string[]
}

export interface SearchablePassage extends StoredPassage {
  /** null, wenn es keinen Vektor des aktuellen Modells gibt. */
  vector: Float32Array | null
}

/** Fester Stand, auf dem eine Antwort beruht. */
export interface Snapshot {
  revision: number
  versionIds: string[]
  passages: SearchablePassage[]
  /** Dokumenttext-ID → Text. */
  texts: Map<string, string>
}

export interface NewAnswer {
  question: string
  searchStatus: SearchStatus
  model: string
  revision: number
  versionIds: string[]
}

export type Registered =
  | { ok: true; versionId: string }
  | { ok: false; reason: 'doppelt'; fileName: string }
  | { ok: false; reason: 'quelle_fehlt' }

type Row = Record<string, unknown>

function toBlob(vector: Float32Array): Uint8Array {
  return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)
}

function toVector(blob: Uint8Array): Float32Array {
  // Kopie: Der Puffer aus SQLite ist nicht sicher auf 4 Byte ausgerichtet.
  return new Float32Array(new Uint8Array(blob).buffer)
}

function toPassage(row: Row): StoredPassage {
  return {
    id: row.id as string,
    documentTextId: row.document_text_id as string,
    title: titleOfVersion(row),
    kind: row.kind as FileKind,
    start: row.start as number,
    end: row.end as number,
    page: row.page as number | null,
    headings: JSON.parse(row.headings as string),
  }
}

export interface User {
  id: string
  name: string
  passwordHash: string
  admin: boolean
}

function toUser(row: Row): User {
  return {
    id: row.id as string,
    name: row.name as string,
    passwordHash: row.password_hash as string,
    admin: row.admin === 1,
  }
}

function toChat(row: Row): ChatView {
  return {
    id: row.id as string,
    notebookId: row.notebook_id as string,
    name: row.name as string | null,
  }
}

/** Alle SQL-Anweisungen. Synchron und in einem Prozess, jede Methode liest also einen festen Stand. */
/** So viele Serverstarts darf ein Import unterbrochen haben, dann gilt er als gescheitert. */
export const MAX_INTERRUPTIONS = 3

export class Store {
  readonly #db: DatabaseSync
  /** Eigene Datei, gleiche Verbindung. */
  readonly admin: AdminStore
  /** Aussagen, Relationen und Entscheidungen, gleiche Verbindung. */
  readonly claims: ClaimStore

  constructor(path: string) {
    this.#db = new DatabaseSync(path)
    this.admin = new AdminStore(this.#db)
    this.claims = new ClaimStore(this.#db)
    this.#db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000;',
    )
    this.#migrate()
    this.#db.exec('PRAGMA foreign_keys = ON')
    this.#transaction(() => this.#indexMissingWords())
  }

  close(): void {
    this.#db.close()
  }

  #migrate(): void {
    const version = this.#get('PRAGMA user_version')?.user_version as number
    if (version > MIGRATIONS.length) {
      throw new Error(`Datenbank ist neuer (${version}) als dieses Programm (${MIGRATIONS.length})`)
    }
    for (let i = version; i < MIGRATIONS.length; i++) {
      this.#transaction(() => {
        this.#db.exec(MIGRATIONS[i] as string)
        if (this.#get('PRAGMA foreign_key_check')) {
          throw new Error(`Migration ${i + 1} hinterlässt ungültige Verweise`)
        }
        this.#db.exec(`PRAGMA user_version = ${i + 1}`)
      })
    }
  }

  #get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.#db.prepare(sql).get(...params)
  }

  #all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.#db.prepare(sql).all(...params)
  }

  #run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.#db.prepare(sql).run(...params).changes)
  }

  #transaction<T>(work: () => T): T {
    return transaction(this.#db, work)
  }

  #bumpRevision(notebookId: string): void {
    this.#run('UPDATE notebook SET revision = revision + 1 WHERE id = ?', notebookId)
  }

  // --- Notebooks und Quellen ---

  /** Alle Notebooks aller Konten, nur für Hintergrundarbeit und Skripte. */
  notebooks(): NotebookView[] {
    return this.#all('SELECT id FROM notebook ORDER BY rowid').map(
      (row) => this.notebook(row.id as string) as NotebookView,
    )
  }

  notebooksOf(userId: string): NotebookView[] {
    return this.#all('SELECT id FROM notebook WHERE owner_id = ? ORDER BY rowid', userId).map(
      (row) => this.notebook(row.id as string) as NotebookView,
    )
  }

  isOwner(userId: string, notebookId: string): boolean {
    return !!this.#get('SELECT 1 FROM notebook WHERE id = ? AND owner_id = ?', notebookId, userId)
  }

  /** null: kein Notebook oder noch ohne Konto. */
  ownerOf(notebookId: string): string | null {
    const row = this.#get('SELECT owner_id AS owner FROM notebook WHERE id = ?', notebookId)
    return (row?.owner as string | null | undefined) ?? null
  }

  notebookOfSource(id: string): string | null {
    const row = this.#get('SELECT notebook_id FROM source WHERE id = ?', id)
    return (row?.notebook_id as string | undefined) ?? null
  }

  notebookOfText(id: string): string | null {
    const row = this.#get(
      `SELECT s.notebook_id FROM document_text d
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id WHERE d.id = ?`,
      id,
    )
    return (row?.notebook_id as string | undefined) ?? null
  }

  notebook(id: string): NotebookView | null {
    const notebook = this.#get('SELECT id, name, revision FROM notebook WHERE id = ?', id)
    if (!notebook) return null
    const sources = new Map<string, SourceView>()
    for (const row of this.#all(
      `SELECT s.id, s.title, s.suggested_id, s.suggested_reason, o.title AS suggested_title
       FROM source s LEFT JOIN source o ON o.id = s.suggested_id
       WHERE s.notebook_id = ? ORDER BY s.seq`,
      id,
    )) {
      sources.set(row.id as string, {
        id: row.id as string,
        title: row.title as string,
        suggestion:
          row.suggested_id === null
            ? null
            : {
                sourceId: row.suggested_id as string,
                title: row.suggested_title as string,
                reason: row.suggested_reason as VersionSuggestion['reason'],
              },
        versions: [],
      })
    }
    const versions = this.#all(
      `SELECT v.*, r.step, r.status, r.done, r.total, r.error, r.retryable,
         d.id AS document_text_id, d.pages_without_text
       FROM source_version v
       JOIN source s ON s.id = v.source_id
       JOIN import_run r ON r.version_id = v.id
       LEFT JOIN document_text d ON d.rowid =
         (SELECT max(rowid) FROM document_text WHERE version_id = v.id)
       WHERE s.notebook_id = ? ORDER BY v.seq DESC`,
      id,
    )
    for (const row of versions) {
      const view: VersionView = {
        id: row.id as string,
        fileName: row.file_name as string,
        kind: row.kind as FileKind,
        createdAt: row.created_at as string,
        selected: row.selected === 1,
        documentTextId: row.document_text_id as string | null,
        pagesWithoutText: JSON.parse((row.pages_without_text as string | null) ?? '[]'),
        import: {
          status: row.status as ImportStatus,
          step: row.step as ImportStep,
          done: row.done as number,
          total: row.total as number,
          error: row.error as string | null,
          retryable: row.retryable === 1,
        },
      }
      sources.get(row.source_id as string)?.versions.push(view)
    }
    return {
      id: notebook.id as string,
      name: notebook.name as string,
      revision: notebook.revision as number,
      sources: [...sources.values()],
    }
  }

  /** Ohne Besitzer (null) ist es über HTTP nicht erreichbar, das ist nur für Skripte gedacht. */
  createNotebook(name: string, ownerId: string | null): NotebookView {
    return this.#transaction(() => this.#insertNotebook(name, ownerId))
  }

  #insertNotebook(name: string, ownerId: string | null): NotebookView {
    const id = randomUUID()
    this.#run('INSERT INTO notebook (id, name, owner_id) VALUES (?, ?, ?)', id, name, ownerId)
    this.createChat(id)
    return this.notebook(id) as NotebookView
  }

  /**
   * Eigenständige Kopie samt Vektoren, Chats, Aussagen und Entscheidungen, sofort durchsuchbar.
   * Was danach in einem der beiden geschieht, sieht das andere nicht. null: kein Notebook.
   */
  copyNotebook(notebookId: string, ownerId: string | null, name?: string): NotebookView | null {
    return this.#transaction(() => this.#copyNotebook(notebookId, ownerId, name))
  }

  #copyNotebook(notebookId: string, ownerId: string | null, name?: string): NotebookView | null {
    const id = copyNotebookRows(this.#db, notebookId, ownerId, name)
    if (id === null) return null
    this.#indexMissingWords()
    if (this.#get('PRAGMA foreign_key_check')) {
      throw new Error('Die Kopie hinterlässt ungültige Verweise')
    }
    return this.notebook(id)
  }

  /** Ohne neue Revision: Der Name ändert keine Antwort. */
  renameNotebook(id: string, name: string): void {
    this.#run('UPDATE notebook SET name = ? WHERE id = ?', name, id)
  }

  /** Gibt die Hashes zurück, die keine Fassung mehr nutzt; null beim letzten Notebook des Besitzers, das bleibt. */
  deleteNotebook(id: string): string[] | null {
    return this.#transaction(() => {
      const other = this.#get(
        `SELECT 1 FROM notebook o JOIN notebook n ON n.owner_id IS o.owner_id
         WHERE n.id = ? AND o.id <> n.id`,
        id,
      )
      if (!other) return null
      const hashes = this.#all(
        `SELECT DISTINCT v.hash FROM source_version v JOIN source s ON s.id = v.source_id
         WHERE s.notebook_id = ?`,
        id,
      )
      this.#run('DELETE FROM notebook WHERE id = ?', id)
      return this.#unused(hashes)
    })
  }

  #unused(hashes: Row[]): string[] {
    return hashes
      .map((row) => row.hash as string)
      .filter((hash) => !this.#get('SELECT 1 FROM source_version WHERE hash = ?', hash))
  }

  /** Schritt „registrieren“. Das Original muss schon geschrieben sein. */
  registerVersion(input: {
    notebookId: string
    sourceId: string | null
    title: string
    fileName: string
    kind: FileKind
    hash: string
  }): Registered {
    return this.#transaction((): Registered => {
      if (
        input.sourceId !== null &&
        !this.#get(
          'SELECT 1 FROM source WHERE id = ? AND notebook_id = ?',
          input.sourceId,
          input.notebookId,
        )
      ) {
        return { ok: false, reason: 'quelle_fehlt' }
      }
      const same = this.#get(
        `SELECT v.file_name FROM source_version v JOIN source s ON s.id = v.source_id
         WHERE s.notebook_id = ? AND v.hash = ?`,
        input.notebookId,
        input.hash,
      )
      if (same) return { ok: false, reason: 'doppelt', fileName: same.file_name as string }

      const sourceId = input.sourceId ?? randomUUID()
      if (input.sourceId === null) {
        this.#run(
          'INSERT INTO source (id, notebook_id, title) VALUES (?, ?, ?)',
          sourceId,
          input.notebookId,
          input.title,
        )
      }
      const versionId = randomUUID()
      this.#run(
        `INSERT INTO source_version (id, source_id, hash, file_name, kind, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        versionId,
        sourceId,
        input.hash,
        input.fileName,
        input.kind,
        new Date().toISOString(),
      )
      this.#run(
        `INSERT INTO import_run (version_id, step, status) VALUES (?, 'lesen', 'wartet')`,
        versionId,
      )
      this.#bumpRevision(input.notebookId)
      return { ok: true, versionId }
    })
  }

  version(id: string): VersionRow | null {
    const row = this.#get(
      `SELECT v.*, s.notebook_id, s.title, r.step, r.status, r.published
       FROM source_version v
       JOIN source s ON s.id = v.source_id
       JOIN import_run r ON r.version_id = v.id
       WHERE v.id = ?`,
      id,
    )
    if (!row) return null
    return {
      id: row.id as string,
      sourceId: row.source_id as string,
      notebookId: row.notebook_id as string,
      title: row.title as string,
      hash: row.hash as string,
      fileName: row.file_name as string,
      kind: row.kind as FileKind,
      step: row.step as ImportStep,
      status: row.status as ImportStatus,
      published: row.published === 1,
    }
  }

  /** Die nächstältere Fassung derselben Quelle, die schon durchsuchbar war. */
  previousVersion(versionId: string): VersionRow | null {
    const row = this.#get(
      `SELECT v.id FROM source_version v JOIN import_run r ON r.version_id = v.id
       JOIN source_version own ON own.source_id = v.source_id
       WHERE own.id = ? AND v.seq < own.seq AND r.published = 1 ORDER BY v.seq DESC LIMIT 1`,
      versionId,
    )
    return row ? this.version(row.id as string) : null
  }

  setSelected(version: VersionRow, selected: boolean): void {
    this.#transaction(() => {
      const changed = this.#run(
        'UPDATE source_version SET selected = ? WHERE id = ? AND selected <> ?',
        Number(selected),
        version.id,
        Number(selected),
      )
      if (changed > 0) this.#bumpRevision(version.notebookId)
    })
  }

  /** Gibt das Notebook und die Hashes zurück, die keine Fassung mehr nutzt; null, wenn es die Quelle nicht gibt. */
  deleteSource(id: string): { notebookId: string; unusedHashes: string[] } | null {
    return this.#transaction(() => {
      const source = this.#get('SELECT notebook_id FROM source WHERE id = ?', id)
      if (!source) return null
      const hashes = this.#all('SELECT DISTINCT hash FROM source_version WHERE source_id = ?', id)
      this.#run('DELETE FROM source WHERE id = ?', id)
      this.#bumpRevision(source.notebook_id as string)
      return {
        notebookId: source.notebook_id as string,
        unusedHashes: this.#unused(hashes),
      }
    })
  }

  /**
   * Was beim ersten Abschluss einer neuen Quelle zu vergleichen ist: die älteren Quellen mit dem
   * Text ihrer neuesten Fassung. null, wenn die Fassung schon einer Quelle zugeordnet wurde.
   */
  suggestionInput(
    version: VersionRow,
  ): { title: string; text: string; candidates: Candidate[] } | null {
    if (version.published) return null
    const others = this.#get(
      'SELECT 1 FROM source_version WHERE source_id = ? AND id <> ?',
      version.sourceId,
      version.id,
    )
    const own = this.textOfVersion(version.id)
    if (others || !own) return null
    const candidates = this.#all(
      `SELECT s.id, s.title, d.text FROM source s
       JOIN document_text d ON d.rowid = (
         SELECT d2.rowid FROM document_text d2
         JOIN source_version v ON v.id = d2.version_id
         JOIN import_run r ON r.version_id = v.id
         WHERE v.source_id = s.id AND r.published = 1
         ORDER BY v.seq DESC, d2.rowid DESC LIMIT 1)
       WHERE s.notebook_id = ? AND s.seq < (SELECT seq FROM source WHERE id = ?)
       ORDER BY s.seq`,
      version.notebookId,
      version.sourceId,
    ).map((row) => ({
      sourceId: row.id as string,
      title: row.title as string,
      text: row.text as string,
    }))
    return { title: version.title, text: own.text, candidates }
  }

  saveSuggestion(sourceId: string, similar: Similar): void {
    this.#run(
      'UPDATE source SET suggested_id = ?, suggested_reason = ? WHERE id = ?',
      similar.sourceId,
      similar.reason,
      sourceId,
    )
  }

  /**
   * Entscheidet den Vorschlag und gibt das Notebook zurück. Annehmen verschiebt alle Fassungen in die
   * ältere Quelle und wählt dort die neueste durchsuchbare der angenommenen aus, auch wenn die ältere
   * Quelle inzwischen selbst eine spätere Fassung bekommen hat. `versionIds` sind die durchsuchbaren
   * Fassungen, deren Vorgängerin sich damit ändern kann, älteste zuerst.
   */
  resolveSuggestion(
    sourceId: string,
    accept: boolean,
  ):
    | { ok: true; notebookId: string; versionIds: string[] }
    | { ok: false; reason: 'quelle_fehlt' | 'kein_vorschlag' } {
    return this.#transaction(() => {
      const source = this.#get(
        'SELECT notebook_id, suggested_id FROM source WHERE id = ?',
        sourceId,
      )
      if (!source) return { ok: false, reason: 'quelle_fehlt' }
      if (source.suggested_id === null) return { ok: false, reason: 'kein_vorschlag' }
      const notebookId = source.notebook_id as string
      if (!accept) {
        this.#run(
          'UPDATE source SET suggested_id = NULL, suggested_reason = NULL WHERE id = ?',
          sourceId,
        )
        return { ok: true, notebookId, versionIds: [] }
      }
      const target = source.suggested_id as string
      const accepted = this.#get(
        `SELECT v.id FROM source_version v JOIN import_run r ON r.version_id = v.id
         WHERE v.source_id = ? AND r.published = 1 ORDER BY v.seq DESC LIMIT 1`,
        sourceId,
      )
      // Der Titel steht im Stichwortindex, und der ändert sich mit der Quelle.
      this.#run(
        `DELETE FROM passage_words WHERE rowid IN (
           SELECT p.seq FROM passage p JOIN document_text d ON d.id = p.document_text_id
           JOIN source_version v ON v.id = d.version_id WHERE v.source_id = ?)`,
        sourceId,
      )
      const changed = this.#all(
        `SELECT v.id FROM source_version v JOIN import_run r ON r.version_id = v.id
         WHERE v.source_id IN (?, ?) AND r.published = 1
           AND v.seq >= (SELECT min(seq) FROM source_version WHERE source_id = ?) ORDER BY v.seq`,
        target,
        sourceId,
        sourceId,
      )
      this.#run('UPDATE source_version SET source_id = ? WHERE source_id = ?', target, sourceId)
      this.#run('UPDATE source SET suggested_id = ? WHERE suggested_id = ?', target, sourceId)
      this.#run('DELETE FROM source WHERE id = ?', sourceId)
      if (accepted) {
        this.#run(
          'UPDATE source_version SET selected = (id = ?) WHERE source_id = ?',
          accepted.id as string,
          target,
        )
      }
      this.#indexMissingWords()
      this.#bumpRevision(notebookId)
      return { ok: true, notebookId, versionIds: changed.map((row) => row.id as string) }
    })
  }

  usedHashes(): Set<string> {
    return new Set(
      this.#all('SELECT DISTINCT hash FROM source_version').map((r) => r.hash as string),
    )
  }

  documentText(id: string): DocumentTextView | null {
    const row = this.#get(
      `SELECT d.*, v.kind, ${VERSION_TITLE} FROM document_text d
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE d.id = ?`,
      id,
    )
    if (!row) return null
    return {
      id: row.id as string,
      versionId: row.version_id as string,
      title: titleOfVersion(row),
      kind: row.kind as FileKind,
      text: row.text as string,
      boxes: JSON.parse(row.boxes as string) as TextBox[],
      pages: JSON.parse(row.pages as string) as PageSize[],
    }
  }

  /** Vektoren je Passage, nach ihrem Beginn. Nur für Passagen, die einen haben. */
  vectors(documentTextId: string, model: string): Map<number, Float32Array> {
    return new Map(
      this.#all(
        'SELECT start, embedding FROM passage WHERE document_text_id = ? AND model = ?',
        documentTextId,
        model,
      ).map((row) => [row.start as number, toVector(row.embedding as Uint8Array)]),
    )
  }

  /** Seite, auf der eine Textstelle beginnt; null ohne Seiten. */
  pageAt(documentTextId: string, position: number): number | null {
    const row = this.#get(
      `SELECT json_extract(b.value, '$.page') AS page
       FROM document_text d, json_each(d.boxes) b
       WHERE d.id = ? AND json_extract(b.value, '$.end') > ?
       ORDER BY b.key LIMIT 1`,
      documentTextId,
      position,
    )
    return (row?.page as number | undefined) ?? null
  }

  // --- Import ---

  /**
   * Beim Start: Unterbrochene Importe warten wieder, aber nicht endlos: Reißt eine Datei den Server
   * mit, würde sie ihn sonst nach jedem Neustart erneut beenden. Gezählt wird nur, was beim Start
   * noch `laeuft`, also ein Absturz; ein geordnetes Ende setzt vorher `pauseImports`. Schon einmal
   * durchsuchbare Fassungen zählen nicht: Ihre Datei wurde bereits gelesen, und als Fehler stünden
   * sie bei einem neuen Einbetten grundlos rot da. Durchsuchbare Fassungen, denen Vektoren des
   * aktuellen Modells fehlen, werden neu eingebettet.
   */
  requeueImports(model: string): void {
    this.#transaction(() => {
      this.#run(
        `UPDATE import_run SET status = 'wartet', interrupted = interrupted + (published = 0)
         WHERE status = 'laeuft'`,
      )
      this.#run(
        `UPDATE import_run SET status = 'fehler', retryable = 1, interrupted = 0, error = ?
         WHERE status = 'wartet' AND published = 0 AND interrupted >= ?`,
        'Der Server wurde beim Einlesen mehrmals beendet. Bitte wiederholen oder die Datei prüfen.',
        MAX_INTERRUPTIONS,
      )
      this.#run(
        `UPDATE import_run SET status = 'wartet', step = 'indexieren', done = 0, total = 0
         WHERE status = 'durchsuchbar' AND version_id IN (
           SELECT d.version_id FROM document_text d JOIN passage p ON p.document_text_id = d.id
           WHERE p.model IS NOT ?)`,
        model,
      )
    })
  }

  /** Geordnetes Ende: Laufende Importe warten wieder, ohne als Absturz zu zählen. */
  pauseImports(): void {
    this.#run(`UPDATE import_run SET status = 'wartet' WHERE status = 'laeuft'`)
  }

  /** Nächster wartender Import des Notebooks, älteste Fassung zuerst. */
  nextImport(notebookId: string): string | null {
    const row = this.#get(
      `SELECT v.id FROM source_version v
       JOIN source s ON s.id = v.source_id
       JOIN import_run r ON r.version_id = v.id
       WHERE s.notebook_id = ? AND r.status = 'wartet' ORDER BY v.seq LIMIT 1`,
      notebookId,
    )
    return (row?.id as string | undefined) ?? null
  }

  /** false, wenn die Fassung inzwischen gelöscht ist. Gilt für alle `…Import…`-Schreibzugriffe. */
  beginImportStep(versionId: string, step: ImportStep): boolean {
    return (
      this.#run(
        `UPDATE import_run SET step = ?, status = 'laeuft', done = 0, total = 0, error = NULL
         WHERE version_id = ?`,
        step,
        versionId,
      ) > 0
    )
  }

  failImport(versionId: string, error: string, retryable: boolean): boolean {
    return (
      this.#run(
        `UPDATE import_run SET status = 'fehler', error = ?, retryable = ?, interrupted = 0
         WHERE version_id = ?`,
        error,
        retryable ? 1 : 0,
        versionId,
      ) > 0
    )
  }

  /** Setzt beim gescheiterten Schritt wieder an. false, wenn nichts gescheitert ist. */
  retryImport(versionId: string): boolean {
    return (
      this.#run(
        `UPDATE import_run SET status = 'wartet', error = NULL, retryable = 0, interrupted = 0
         WHERE version_id = ? AND status = 'fehler'`,
        versionId,
      ) > 0
    )
  }

  hasDocumentText(versionId: string, parser: string): boolean {
    return !!this.#get(
      'SELECT 1 FROM document_text WHERE version_id = ? AND parser = ?',
      versionId,
      parser,
    )
  }

  saveDocumentText(versionId: string, parser: string, extracted: ExtractedText): boolean {
    return this.#transaction(() => {
      if (
        this.#run('UPDATE import_run SET parser = ? WHERE version_id = ?', parser, versionId) === 0
      )
        return false
      this.#run(
        `INSERT INTO document_text (id, version_id, parser, text, boxes, pages, pages_without_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        versionId,
        parser,
        extracted.text,
        JSON.stringify(extracted.boxes),
        JSON.stringify(extracted.pages),
        JSON.stringify(extracted.pagesWithoutText),
      )
      return true
    })
  }

  /** Neuester Text der Fassung. */
  textOfVersion(versionId: string): { id: string; text: string; boxes: TextBox[] } | null {
    const row = this.#get(
      `SELECT id, text, boxes FROM document_text WHERE version_id = ? ORDER BY rowid DESC LIMIT 1`,
      versionId,
    )
    if (!row) return null
    return {
      id: row.id as string,
      text: row.text as string,
      boxes: JSON.parse(row.boxes as string),
    }
  }

  /** Ersetzt alle Passagen der Fassung; je Fassung gibt es nur die Passagen eines Texts. */
  replacePassages(versionId: string, documentTextId: string, passages: NewPassage[]): void {
    this.#transaction(() => {
      this.#run(
        `DELETE FROM passage WHERE document_text_id IN
           (SELECT id FROM document_text WHERE version_id = ?)`,
        versionId,
      )
      const document = this.#get(
        `SELECT s.title, d.text FROM document_text d
         JOIN source_version v ON v.id = d.version_id
         JOIN source s ON s.id = v.source_id WHERE d.id = ?`,
        documentTextId,
      )
      if (!document) throw new Error('Kein Dokumenttext')
      for (const [i, p] of passages.entries()) {
        this.#run(
          `INSERT INTO passage (id, document_text_id, start, "end", page, headings, hash)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          // Feste Breite, damit die Reihenfolge nach ID der im Dokument entspricht.
          `${documentTextId}#${String(i).padStart(6, '0')}`,
          documentTextId,
          p.start,
          p.end,
          p.page,
          JSON.stringify(p.headings),
          p.hash,
        )
        this.#indexWords(
          this.#get('SELECT last_insert_rowid() AS seq')?.seq as number,
          document.title as string,
          p.headings,
          (document.text as string).slice(p.start, p.end),
        )
      }
    })
  }

  #indexWords(seq: number, title: string, headings: string[], text: string): void {
    this.#run(
      'INSERT INTO passage_words (rowid, words) VALUES (?, ?)',
      seq,
      indexText(searchInput(title, headings, text)),
    )
  }

  /** Passagen aus der Zeit vor dem Stichwortindex oder nach einem Wechsel der Quelle. */
  #indexMissingWords(): void {
    const rows = this.#all(
      `SELECT p.seq, p.document_text_id, p.start, p."end", p.headings, s.title FROM passage p
       JOIN document_text d ON d.id = p.document_text_id
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE p.seq NOT IN (SELECT rowid FROM passage_words) ORDER BY p.document_text_id`,
    )
    let document = { id: '', text: '' }
    for (const row of rows) {
      const id = row.document_text_id as string
      if (document.id !== id) {
        const text = this.#get('SELECT text FROM document_text WHERE id = ?', id)?.text as string
        document = { id, text }
      }
      this.#indexWords(
        row.seq as number,
        row.title as string,
        JSON.parse(row.headings as string),
        document.text.slice(row.start as number, row.end as number),
      )
    }
  }

  /** IDs der ausgewählten Passagen mit mindestens einem Stichwort der Frage, beste zuerst. */
  keywordHits(notebookId: string, question: string): string[] {
    const match = matchQuery(question)
    if (match === null) return []
    const rows = this.#all(
      `SELECT p.id, p.document_text_id, p.start, p."end", p.headings FROM passage_words w
       JOIN passage p ON p.seq = w.rowid
       JOIN document_text d ON d.id = p.document_text_id
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE passage_words MATCH ? AND s.notebook_id = ? AND v.selected = 1
       ORDER BY bm25(passage_words), p.id`,
      match,
      notebookId,
    )
    const texts = new Map<string, string>()
    const textOf = (id: string) => {
      const known = texts.get(id)
      if (known !== undefined) return known
      const text = this.#get('SELECT text FROM document_text WHERE id = ?', id)?.text as string
      texts.set(id, text)
      return text
    }
    return numberedFirst(question, rows, (row) => ({
      headings: JSON.parse(row.headings as string),
      text: textOf(row.document_text_id as string).slice(row.start as number, row.end as number),
    })).map((row) => row.id as string)
  }

  /** Nächste Passagen der Fassung ohne Vektor dieses Modells, mit Text. */
  passagesToEmbed(
    versionId: string,
    model: string,
    limit: number,
  ): (StoredPassage & { text: string })[] {
    const rows = this.#all(
      `SELECT p.*, s.title, v.kind FROM passage p
       JOIN document_text d ON d.id = p.document_text_id
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE v.id = ? AND p.model IS NOT ? ORDER BY p.id LIMIT ?`,
      versionId,
      model,
      limit,
    )
    if (rows.length === 0) return []
    // In JavaScript schneiden: substr() zählt Codepunkte, Positionen sind UTF-16-Einheiten.
    const text = this.textOfVersion(versionId)?.text ?? ''
    return rows.map((row) => {
      const p = toPassage(row)
      return { ...p, text: text.slice(p.start, p.end) }
    })
  }

  saveEmbeddings(model: string, rows: { id: string; vector: Float32Array }[]): void {
    this.#transaction(() => {
      for (const { id, vector } of rows) {
        this.#run(
          'UPDATE passage SET embedding = ?, model = ?, dimension = ? WHERE id = ?',
          toBlob(vector),
          model,
          vector.length,
          id,
        )
      }
    })
  }

  /** Fortschritt aus dem Bestand gezählt, nicht mitgeführt. */
  updateEmbeddingProgress(versionId: string, model: string): boolean {
    const count = this.#get(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE p.model = ?) AS done
       FROM passage p JOIN document_text d ON d.id = p.document_text_id WHERE d.version_id = ?`,
      model,
      versionId,
    )
    return (
      this.#run(
        'UPDATE import_run SET done = ?, total = ?, model = ? WHERE version_id = ?',
        count?.done as number,
        count?.total as number,
        model,
        versionId,
      ) > 0
    )
  }

  /**
   * Abschluss: durchsuchbar, Auswahl und Revision in einer Transaktion. Die neue Fassung löst die
   * übrigen derselben Quelle ab, außer eine neuere ist schon fertig (späte Wiederholung).
   */
  finishImport(versionId: string): boolean {
    return this.#transaction(() => {
      const version = this.version(versionId)
      if (!version) return false
      this.#run(
        `UPDATE import_run SET status = 'durchsuchbar', error = NULL, published = 1,
           interrupted = 0
         WHERE version_id = ?`,
        versionId,
      )
      if (version.published) return true
      const newer = this.#get(
        `SELECT 1 FROM source_version v JOIN import_run r ON r.version_id = v.id
         WHERE v.source_id = ? AND r.published = 1
           AND v.seq > (SELECT seq FROM source_version WHERE id = ?)`,
        version.sourceId,
        versionId,
      )
      if (newer) return true
      this.#run(
        'UPDATE source_version SET selected = (id = ?) WHERE source_id = ?',
        versionId,
        version.sourceId,
      )
      this.#bumpRevision(version.notebookId)
      return true
    })
  }

  // --- Fragen und Antworten ---

  snapshot(notebookId: string, model: string): Snapshot {
    const revision = this.#get('SELECT revision FROM notebook WHERE id = ?', notebookId)
      ?.revision as number
    const selected = `FROM source_version v JOIN source s ON s.id = v.source_id
      WHERE s.notebook_id = ? AND v.selected = 1`
    const versionIds = this.#all(`SELECT v.id ${selected} ORDER BY v.seq`, notebookId).map(
      (r) => r.id as string,
    )
    const rows = this.#all(
      `SELECT p.id, p.document_text_id, p.start, p."end", p.page, p.headings, ${VERSION_TITLE}, v.kind,
         CASE WHEN p.model = ? THEN p.embedding END AS embedding
       FROM passage p
       JOIN document_text d ON d.id = p.document_text_id
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE s.notebook_id = ? AND v.selected = 1 ORDER BY p.id`,
      model,
      notebookId,
    )
    const passages = rows.map((row) => ({
      ...toPassage(row),
      vector: row.embedding === null ? null : toVector(row.embedding as Uint8Array),
    }))
    const texts = new Map<string, string>()
    for (const row of this.#all(
      `SELECT id, text FROM document_text WHERE version_id IN (SELECT v.id ${selected})`,
      notebookId,
    )) {
      texts.set(row.id as string, row.text as string)
    }
    return { revision, versionIds, passages, texts }
  }

  // --- Chats und Antworten ---

  /** Zuletzt benutzte zuerst, ein unbenutzter ganz oben. */
  chats(notebookId: string): ChatView[] {
    return this.#all(
      `SELECT c.id, c.notebook_id, c.name FROM chat c WHERE c.notebook_id = ?
       ORDER BY c.name IS NOT NULL,
         (SELECT max(m.seq) FROM message m WHERE m.chat_id = c.id) DESC NULLS FIRST, c.seq DESC`,
      notebookId,
    ).map(toChat)
  }

  chat(id: string): ChatView | null {
    const row = this.#get('SELECT id, notebook_id, name FROM chat WHERE id = ?', id)
    return row ? toChat(row) : null
  }

  /** Gibt es noch einen unbenutzten Chat, kommt der zurück: Leere sammeln sich so nicht an. */
  createChat(notebookId: string): ChatView {
    const unused = this.#get(
      'SELECT id, notebook_id, name FROM chat WHERE notebook_id = ? AND name IS NULL',
      notebookId,
    )
    if (unused) return toChat(unused)
    const id = randomUUID()
    this.#run('INSERT INTO chat (id, notebook_id) VALUES (?, ?)', id, notebookId)
    return { id, notebookId, name: null }
  }

  renameChat(id: string, name: string): void {
    this.#run('UPDATE chat SET name = ? WHERE id = ?', name, id)
  }

  /** Die erste Frage gibt dem Chat seinen Namen. */
  nameChatAfter(id: string, question: string): void {
    const name = Array.from(question.replace(/\s+/g, ' ').trim()).slice(0, 100).join('').trim()
    this.#run('UPDATE chat SET name = ? WHERE id = ? AND name IS NULL', name, id)
  }

  /** Löscht auch die Antworten. Nach dem letzten Chat beginnt ein neuer. */
  deleteChat({ id, notebookId }: ChatView): void {
    this.#transaction(() => {
      this.#run('DELETE FROM chat WHERE id = ?', id)
      if (!this.#get('SELECT 1 FROM chat WHERE notebook_id = ?', notebookId)) {
        this.createChat(notebookId)
      }
    })
  }

  createAnswer(chatId: string, input: NewAnswer): AnswerView {
    const id = randomUUID()
    this.#run(
      `INSERT INTO message
         (id, chat_id, question, search_status, status, model, revision, versions, created_at)
       VALUES (?, ?, ?, ?, 'wird_erzeugt', ?, ?, ?, ?)`,
      id,
      chatId,
      input.question,
      input.searchStatus,
      input.model,
      input.revision,
      JSON.stringify(input.versionIds),
      new Date().toISOString(),
    )
    return this.answer(id) as AnswerView
  }

  setAnswerStatus(id: string, status: AnswerStatus): void {
    this.#run('UPDATE message SET status = ? WHERE id = ?', status, id)
  }

  /** Speichert das Ergebnis. Zitate auf inzwischen gelöschte Quellen bekommen keine Dokumenttext-ID. */
  finishAnswer(
    id: string,
    segments: AnswerSegment[],
    error: string | null,
    trace: AnswerTrace = { found: [], cited: [] },
  ): AnswerView {
    return this.#transaction(() => {
      this.#run(
        'UPDATE message SET segments = ?, status = ?, error = ?, found = ? WHERE id = ?',
        JSON.stringify(segments.map(({ text, invalidCitation }) => ({ text, invalidCitation }))),
        error === null ? 'fertig' : 'unvollstaendig',
        error,
        JSON.stringify(trace.found),
        id,
      )
      for (const [s, segment] of segments.entries()) {
        for (const [c, citation] of segment.citations.entries()) {
          this.#run(
            `INSERT INTO citation
               (id, message_id, segment, position, document_text_id, title, kind, start, "end", quoted, page)
             VALUES (?, ?, ?, ?, (SELECT id FROM document_text WHERE id = ?), ?, ?, ?, ?, ?, ?)`,
            citation.id,
            id,
            s,
            c,
            citation.documentTextId,
            citation.title,
            citation.kind,
            citation.start,
            citation.end,
            citation.quoted,
            citation.page,
          )
        }
      }
      // Inzwischen gelöschte Aussagen fallen heraus.
      for (const { citationId, claimId, state } of trace.cited) {
        this.#run(
          `INSERT INTO citation_claim (citation_id, claim_id, state)
           SELECT t.id, c.id, ? FROM citation t, claim c WHERE t.id = ? AND c.id = ?`,
          state,
          citationId,
          claimId,
        )
      }
      return this.answer(id) as AnswerView
    })
  }

  answer(id: string): AnswerView | null {
    return this.#answers('id = ?', id)[0] ?? null
  }

  answers(chatId: string): AnswerView[] {
    return this.#answers('chat_id = ?', chatId)
  }

  /** Fassungen, die bei der jeweiligen Frage ausgewählt waren. */
  answerVersions(chatId: string): Map<string, string[]> {
    const rows = this.#all('SELECT id, versions FROM message WHERE chat_id = ?', chatId)
    return new Map(rows.map((r) => [r.id as string, JSON.parse(r.versions as string) as string[]]))
  }

  #answers(where: string, param: string): AnswerView[] {
    const citations = new Map<string, CitationView[]>()
    for (const row of this.#all(
      `SELECT * FROM citation WHERE message_id IN (SELECT id FROM message WHERE ${where})
       ORDER BY message_id, segment, position`,
      param,
    )) {
      const key = `${row.message_id}/${row.segment}`
      const list = citations.get(key) ?? []
      citations.set(key, list)
      list.push({
        id: row.id as string,
        title: row.title as string,
        kind: row.kind as FileKind | null,
        documentTextId: row.document_text_id as string | null,
        start: row.start as number,
        end: row.end as number,
        quoted: row.quoted as string,
        page: row.page as number | null,
      })
    }
    return this.#all(`SELECT * FROM message WHERE ${where} ORDER BY seq`, param).map((row) => ({
      id: row.id as string,
      question: row.question as string,
      segments: (
        JSON.parse(row.segments as string) as { text: string; invalidCitation: boolean }[]
      ).map((segment, i) => ({ ...segment, citations: citations.get(`${row.id}/${i}`) ?? [] })),
      searchStatus: row.search_status as SearchStatus,
      status: row.status as AnswerStatus,
      error: row.error as string | null,
      model: row.model as string,
      revision: row.revision as number,
      createdAt: row.created_at as string,
    }))
  }

  /** Beim Start: Antworten, die ein Absturz offen gelassen hat. */
  closeHangingAnswers(error: string): number {
    return this.#run(
      `UPDATE message SET status = 'unvollstaendig', error = ?
       WHERE status IN ('wird_erzeugt', 'wird_geprueft')`,
      error,
    )
  }

  // --- Konten und Sitzungen ---

  users(): User[] {
    return this.#all('SELECT * FROM user ORDER BY rowid').map(toUser)
  }

  /** Groß- und Kleinschreibung zählt nicht. */
  userByName(name: string): User | null {
    const row = this.#get('SELECT * FROM user WHERE name = ?', name)
    return row ? toUser(row) : null
  }

  /**
   * Jedes Konto hat mindestens ein Notebook. Das erste Admin-Konto übernimmt die Notebooks ohne
   * Besitzer: den Bestand aus der Zeit vor den Konten oder die Demo. Mit `copyOf` bekommt das
   * Konto stattdessen eine eigene Kopie dieses Notebooks. null: Der Name ist vergeben.
   */
  createUser(input: {
    name: string
    passwordHash: string
    admin: boolean
    copyOf?: string | undefined
  }): User | null {
    return this.#transaction(() => {
      if (this.userByName(input.name)) return null
      if (
        input.copyOf !== undefined &&
        !this.#get('SELECT 1 FROM notebook WHERE id = ?', input.copyOf)
      ) {
        throw new Error('Das Notebook für die Kopie gibt es nicht')
      }
      const firstAdmin = input.admin && !this.#get('SELECT 1 FROM user WHERE admin = 1')
      const id = randomUUID()
      this.#run(
        'INSERT INTO user (id, name, password_hash, admin, created_at) VALUES (?, ?, ?, ?, ?)',
        id,
        input.name,
        input.passwordHash,
        Number(input.admin),
        new Date().toISOString(),
      )
      if (input.copyOf !== undefined) this.#copyNotebook(input.copyOf, id)
      if (firstAdmin) this.#run('UPDATE notebook SET owner_id = ? WHERE owner_id IS NULL', id)
      if (!this.#get('SELECT 1 FROM notebook WHERE owner_id = ?', id)) {
        this.#insertNotebook('Mein Notebook', id)
      }
      return { id, name: input.name, passwordHash: input.passwordHash, admin: input.admin }
    })
  }

  /** Beendet alle Sitzungen des Kontos. */
  setPassword(userId: string, passwordHash: string): void {
    this.#transaction(() => {
      this.#run('UPDATE user SET password_hash = ? WHERE id = ?', passwordHash, userId)
      this.#run('DELETE FROM session WHERE user_id = ?', userId)
    })
  }

  createSession(tokenHash: string, userId: string, expiresAt: number): void {
    this.#run('DELETE FROM session WHERE expires_at <= ?', Date.now())
    this.#run(
      'INSERT INTO session (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      tokenHash,
      userId,
      expiresAt,
    )
  }

  sessionUser(tokenHash: string): User | null {
    const row = this.#get(
      `SELECT u.* FROM session s JOIN user u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      tokenHash,
      Date.now(),
    )
    return row ? toUser(row) : null
  }

  deleteSession(tokenHash: string): void {
    this.#run('DELETE FROM session WHERE token_hash = ?', tokenHash)
  }
}
