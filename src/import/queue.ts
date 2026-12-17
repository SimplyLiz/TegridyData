import { createHash } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { forAccount } from '../admin/account.ts'
import { AccountLimitError, BudgetError } from '../admin/budget.ts'
import type { Embedder } from '../embeddings/embedder.ts'
import { ExtractError, type Extractor } from '../extract/extract.ts'
import type { Log } from '../log.ts'
import { searchInput } from '../passages/input.ts'
import { splitPassages } from '../passages/split.ts'
import type { ImportStep, TextBox } from '../shared/api.ts'
import type { OriginalFiles } from '../store/files.ts'
import type { Store, VersionRow } from '../store/store.ts'
import { findPrevious } from './similar.ts'

const BATCH_SIZE = 16

/**
 * Grob 40 Seiten. Kosten und Dauer der Auswertung wachsen mit dem Text, nicht mit der Dateigröße.
 * Schon importierte Dokumente bleiben.
 */
export const MAX_TEXT_CHARS = 100_000

/** Ohne Interna. Extraktionsfehler bringen ihre Meldung selbst mit. */
const STEP_ERRORS: Record<ImportStep, string> = {
  registrieren: 'Die Datei konnte nicht gespeichert werden.',
  lesen: 'Die Datei konnte nicht gelesen werden.',
  zerlegen: 'Der Text konnte nicht in Passagen zerlegt werden.',
  indexieren:
    'Der Suchindex konnte nicht aufgebaut werden. „Wiederholen“ macht an derselben Stelle weiter.',
}

/** Gleicher Inhalt unter gleichem Überschriftenpfad, unabhängig von Umbruch und Unicode-Form. */
export function passageHash(text: string, headings: string[]): string {
  const normalize = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim()
  return createHash('sha256')
    .update(JSON.stringify([normalize(text), headings.map(normalize)]))
    .digest('hex')
}

function pageOf(boxes: TextBox[], position: number): number | null {
  return boxes.find((box) => box.end > position)?.page ?? null
}

/**
 * Die Warteschlange steht in der Datenbank (`import_run.status = 'wartet'`), hier läuft nur je
 * Notebook höchstens eine Schleife, die sie abarbeitet.
 */
export class ImportQueue {
  readonly #store: Store
  readonly #files: OriginalFiles
  readonly #extractors: Extractor[]
  readonly #embedder: Embedder
  readonly #log: Log
  readonly #onSearchable: (versionId: string) => void
  readonly #running = new Map<string, Promise<void>>()
  #stopped = false

  constructor(deps: {
    store: Store
    files: OriginalFiles
    extractors: Extractor[]
    embedder: Embedder
    log: Log
    /** Nach jedem Abschluss. Ein Fehler darin ändert am Import nichts. */
    onSearchable?: (versionId: string) => void
  }) {
    this.#store = deps.store
    this.#files = deps.files
    this.#extractors = deps.extractors
    this.#embedder = deps.embedder
    this.#log = deps.log
    this.#onSearchable = deps.onSearchable ?? (() => {})
  }

  /** Nach dem Serverstart: offene Importe laufen weiter. */
  resume(): void {
    this.#store.requeueImports(this.#embedder.model)
    for (const notebook of this.#store.notebooks()) this.wake(notebook.id)
  }

  wake(notebookId: string): void {
    if (this.#stopped || this.#running.has(notebookId)) return
    const loop = this.#work(notebookId)
      .catch((error) => this.#log('Import: Warteschlange abgebrochen', error))
      .finally(() => this.#running.delete(notebookId))
    this.#running.set(notebookId, loop)
  }

  /** Wartet, bis nichts mehr läuft. */
  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.all(this.#running.values())
  }

  /**
   * Geordnetes Ende: Laufende Importe warten wieder und werden beim Start fortgesetzt, ohne als
   * Absturz zu zählen. Danach kein Schreibzugriff mehr.
   */
  stop(): void {
    this.#stopped = true
    this.#store.pauseImports()
  }

  async #work(notebookId: string): Promise<void> {
    for (;;) {
      await setImmediate()
      if (this.#stopped) return
      const versionId = this.#store.nextImport(notebookId)
      if (versionId === null) return
      await this.#import(versionId)
    }
  }

  async #import(versionId: string): Promise<void> {
    const version = this.#store.version(versionId)
    if (!version) return
    const steps: [ImportStep, () => Promise<void> | void][] = [
      ['lesen', () => this.#read(version)],
      ['zerlegen', () => this.#split(version)],
      // Unter dem Konto des Notebooks: Bezahlte Embeddings zählen gegen dessen Grenze.
      [
        'indexieren',
        () => forAccount(this.#store.ownerOf(version.notebookId), () => this.#index(version)),
      ],
    ]
    const first = steps.findIndex(([step]) => step === version.step)
    for (const [step, run] of steps.slice(Math.max(first, 0))) {
      if (!this.#store.beginImportStep(versionId, step)) return
      try {
        await run()
      } catch (error) {
        // Wurde die Quelle währenddessen gelöscht, fehlt auch die Zeile: kein Fehler.
        if (this.#stopped || !this.#store.version(versionId)) return
        this.#log(`Import ${versionId}: Schritt „${step}“ gescheitert`, error)
        this.#store.failImport(
          versionId,
          error instanceof ExtractError
            ? error.message
            : error instanceof AccountLimitError
              ? 'Das Kostenlimit deines Kontos ist erreicht.'
              : error instanceof BudgetError
                ? 'Für Embeddings ist kein ausreichender Betrag freigegeben.'
                : STEP_ERRORS[step],
          !(error instanceof ExtractError),
        )
        return
      }
      if (this.#stopped) return
    }
    this.#suggest(versionId)
    if (!this.#store.finishImport(versionId)) return
    try {
      this.#onSearchable(versionId)
    } catch (error) {
      this.#log(`Import ${versionId}: Das Erschließen konnte nicht beginnen`, error)
    }
  }

  /** Vor dem Abschluss und ohne await dazwischen: Wer „durchsuchbar“ sieht, sieht auch den Vorschlag. */
  #suggest(versionId: string): void {
    const version = this.#store.version(versionId)
    const input = version && this.#store.suggestionInput(version)
    const similar = input && findPrevious(input, input.candidates)
    if (similar) this.#store.saveSuggestion(version.sourceId, similar)
  }

  async #read(version: VersionRow): Promise<void> {
    const extractor = this.#extractors.find((e) => e.kind === version.kind)
    if (!extractor) throw new Error(`Kein Extractor für ${version.kind}`)
    if (this.#store.hasDocumentText(version.id, extractor.parser)) return
    const extracted = await extractor.extract(await this.#files.read(version.hash))
    if (this.#stopped) return
    if (extracted.text.trim() === '') {
      throw new ExtractError('Das Dokument enthält keinen lesbaren Text.')
    }
    if (extracted.text.length > MAX_TEXT_CHARS) {
      const [length, most] = [extracted.text.length, MAX_TEXT_CHARS].map((n) =>
        n.toLocaleString('de-DE'),
      )
      throw new ExtractError(
        `Das Dokument ist zu lang: ${length} Zeichen Text, möglich sind ${most}. Teile es auf.`,
      )
    }
    this.#store.saveDocumentText(version.id, extractor.parser, extracted)
  }

  #split(version: VersionRow): void {
    const document = this.#store.textOfVersion(version.id)
    if (!document) throw new Error('Kein Dokumenttext')
    const passages = splitPassages(document.text, version.kind).map((p) => ({
      ...p,
      page: pageOf(document.boxes, p.start),
      hash: passageHash(document.text.slice(p.start, p.end), p.headings),
    }))
    this.#store.replacePassages(version.id, document.id, passages)
  }

  async #index(version: VersionRow): Promise<void> {
    const model = this.#embedder.model
    while (this.#store.updateEmbeddingProgress(version.id, model)) {
      const batch = this.#store.passagesToEmbed(version.id, model, BATCH_SIZE)
      if (batch.length === 0) return
      const vectors = await this.#embedder.embed(
        batch.map((p) => searchInput(p.title, p.headings, p.text)),
        'passage',
      )
      if (this.#stopped) return
      if (vectors.length !== batch.length) throw new Error('Falsche Anzahl Vektoren')
      this.#store.saveEmbeddings(
        model,
        batch.map((p, i) => ({ id: p.id, vector: vectors[i] as Float32Array })),
      )
    }
  }
}
