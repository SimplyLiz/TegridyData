/** Hintergrundlauf für Schritt 5 und 6 aus 5.3: erschließt und gleicht ab, was durchsuchbar ist. */
import { setImmediate } from 'node:timers/promises'
import { forAccount } from '../admin/account.ts'
import { AccountLimitError } from '../admin/budget.ts'
import { runningLines } from '../import/running-lines.ts'
import type { Log } from '../log.ts'
import { NO_TOKENS, type StructuredModel, StructuredModelError } from '../model/structured.ts'
import { cosine } from '../search/search.ts'
import type { KnowledgeRun, RunUsage, StoredClaim } from '../store/claims.ts'
import type { Store } from '../store/store.ts'
import type { RelateDocument, RelateDocuments, Similarity } from './candidates.ts'
import { type CarryOver, carryOver, moveConditions, sameConditions } from './carry.ts'
import { pairVersions } from './diff.ts'
import { EXTRACT_VERSION, extractClaims, findConditions, hash } from './extract.ts'
import { RECHECK_BATCH, recheckClaims } from './recheck.ts'
import { RELATE_VERSION, reconcileClaim } from './relate.ts'

/** Stand von Prompts und Schemas. Ändert er sich, wird beim nächsten Start alles neu erschlossen. */
export const KNOWLEDGE_VERSION = hash(JSON.stringify([EXTRACT_VERSION, RELATE_VERSION]))

const RETRY = '„Wiederholen“ macht an derselben Stelle weiter.'
const UNREACHABLE = `Das Modell ist nicht erreichbar. ${RETRY}`
const LIMIT = `Für die Auswertung mit Claude ist kein ausreichender Betrag freigegeben. ${RETRY}`
const ACCOUNT_LIMIT = 'Das Kostenlimit deines Kontos ist erreicht.'
const HELD = 'Noch nicht ausgewertet, denn das kostet Geld. „Wiederholen“ startet die Auswertung.'
const UNUSABLE = `Das Modell lieferte kein brauchbares Ergebnis. ${RETRY}`
const FAILED = `Das Dokument konnte nicht ausgewertet werden. ${RETRY}`

/** Der Lauf nimmt nichts mehr an: Quelle gelöscht, Lauf ersetzt oder Text neu zerlegt. */
class LostRun extends Error {}

function keep(saved: boolean): void {
  if (!saved) throw new LostRun()
}

const NO_USAGE: Readonly<RunUsage> = { inputTokens: 0, outputTokens: 0, durationMs: 0 }

interface Active {
  runId: string
  controller: AbortController
}

/** Ein Lauf in Arbeit. `model` wartet auf Fragen und zählt mit, `spent` gibt den Verbrauch heraus. */
interface Work {
  run: KnowledgeRun
  model: StructuredModel
  signal: AbortSignal
  spent(): RunUsage
}

/**
 * Die Warteschlange steht in der Datenbank (`knowledge_run.status = 'wartet'`). Über alle Notebooks
 * arbeitet nur eine Schleife, deshalb läuft nie mehr als ein Modellaufruf.
 */
export class KnowledgeQueue {
  readonly #store: Store
  readonly #model: StructuredModel
  readonly #paid: boolean
  readonly #embeddingModel: string
  readonly #waitForQuiet: (signal: AbortSignal) => Promise<void>
  readonly #log: Log
  #loop: Promise<void> | null = null
  #active: Active | null = null
  #stopped = false

  constructor(deps: {
    store: Store
    model: StructuredModel
    /** Kostet Geld: Jedes Dokument wird erst ausgewertet, wenn der Nutzer es einzeln startet. */
    paid?: boolean
    /** Modell der gespeicherten Passagenvektoren. */
    embeddingModel: string
    /** Wartet, bis keine Frage des Nutzers läuft. Wird vor jedem Modellaufruf abgewartet. */
    waitForQuiet: (signal: AbortSignal) => Promise<void>
    log: Log
  }) {
    this.#store = deps.store
    this.#model = deps.model
    this.#paid = deps.paid ?? false
    this.#embeddingModel = deps.embeddingModel
    this.#waitForQuiet = deps.waitForQuiet
    this.#log = deps.log
  }

  get #stand() {
    return { model: this.#model.name, prompt: KNOWLEDGE_VERSION }
  }

  /**
   * Nach dem Serverstart: Offene Läufe gehen weiter, fehlende und veraltete beginnen. Mit einem
   * bezahlten Modell beginnt nichts von selbst, und veraltete Ergebnisse bleiben, wie sie sind.
   */
  resume(): void {
    this.#store.claims.requeueRuns()
    if (this.#paid) {
      for (const versionId of this.#store.claims.searchableVersions()) {
        const status = this.#store.claims.latestRun(versionId)?.status
        if (status !== 'fertig' && status !== 'fehler') this.#hold(versionId)
      }
      return
    }
    for (const versionId of this.#store.claims.searchableVersions()) this.#start(versionId)
    this.#wake()
  }

  /**
   * Sobald eine Fassung durchsuchbar ist. Ohne Wirkung, wenn ihr Lauf noch passt. `fresh` beginnt
   * trotzdem neu, etwa wenn die Fassung inzwischen zu einer anderen Quelle gehört.
   */
  enqueue(versionId: string, fresh = false): void {
    if (this.#stopped) return
    this.#begins(versionId, fresh)
    this.sourcesChanged()
    this.#wake()
  }

  /** Setzt einen gescheiterten Lauf fort. false, wenn nichts gescheitert ist. */
  retry(versionId: string): boolean {
    const { claims } = this.#store
    const run = claims.latestRun(versionId)
    if (this.#stopped || run?.status !== 'fehler') return false
    const { model, prompt } = this.#stand
    const fits = run.model === model && run.prompt === prompt
    // Passt der Lauf nicht mehr zu Text, Modell oder Prompt, beginnt ein neuer.
    if (!(fits && claims.retryRun(run.id))) this.#start(versionId, true)
    this.#wake()
    return claims.latestRun(versionId)?.status === 'wartet'
  }

  /** Nach dem Löschen einer Quelle oder eines Notebooks: bricht ab, wofür es keinen Lauf mehr gibt. */
  sourcesChanged(): void {
    if (this.#active && !this.#isRunning(this.#active.runId)) this.#active.controller.abort()
  }

  /** Wartet, bis nichts mehr läuft. */
  async idle(): Promise<void> {
    while (this.#loop) await this.#loop
  }

  /** Ab jetzt kein Schreibzugriff mehr. Der Stand bleibt `laeuft` und wird beim Start fortgesetzt. */
  stop(): void {
    this.#stopped = true
    this.#active?.controller.abort()
  }

  #start(versionId: string, fresh = false): void {
    const text = this.#store.textOfVersion(versionId)
    if (text) this.#store.claims.startRun(text.id, this.#stand, fresh)
  }

  /** Ein neuer Lauf ohne Auftrag des Nutzers. Ein schon gestarteter läuft weiter. */
  #begins(versionId: string, fresh = false): void {
    const before = this.#store.claims.latestRun(versionId)?.id
    this.#start(versionId, fresh)
    const isNew = this.#store.claims.latestRun(versionId)?.id !== before
    if (this.#paid && isNew) this.#hold(versionId)
  }

  #hold(versionId: string): void {
    this.#start(versionId)
    const run = this.#store.claims.latestRun(versionId)
    if (run) this.#store.claims.failRun(run.id, HELD, true)
  }

  #isRunning(runId: string): boolean {
    return this.#store.claims.run(runId)?.status === 'laeuft'
  }

  #wake(): void {
    if (this.#stopped || this.#loop) return
    this.#loop = this.#work().catch((error) => {
      this.#loop = null
      this.#log('Wissen: Warteschlange abgebrochen', error)
    })
  }

  async #work(): Promise<void> {
    for (;;) {
      await setImmediate()
      const run = this.#stopped ? null : this.#store.claims.nextRun()
      if (!run) {
        // Ohne await nach `nextRun`: Wer danach weckt, startet eine neue Schleife.
        this.#loop = null
        return
      }
      const owner = this.#store.ownerOf(run.notebookId)
      await forAccount(owner, () => this.#process(run))
    }
  }

  async #process(run: KnowledgeRun): Promise<void> {
    const controller = new AbortController()
    const { signal } = controller
    this.#active = { runId: run.id, controller }
    const work = this.#begin(run, controller)
    try {
      const carry = await this.#extract(work)
      await this.#reconcile(work, carry)
      await this.#recheck(work)
      keep(this.#store.claims.finishRun(run.id))
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof LostRun) this.#replace(run)
      else this.#fail(work, error)
    } finally {
      this.#active = null
    }
  }

  #fail({ run, spent }: Work, error: unknown): void {
    this.#log(`Wissen: Lauf ${run.id} gescheitert`, error)
    const message = !(error instanceof StructuredModelError)
      ? FAILED
      : error.failure === 'anfrage'
        ? UNREACHABLE
        : error.failure === 'limit'
          ? error.cause instanceof AccountLimitError
            ? ACCOUNT_LIMIT
            : LIMIT
          : UNUSABLE
    this.#store.claims.addUsage(run.id, spent())
    this.#store.claims.failRun(run.id, message, true)
  }

  /**
   * Wurde der Text neu zerlegt, bliebe der Lauf für immer offen. Ein neuer ersetzt ihn. Ist er
   * gelöscht oder schon ersetzt, gibt es nichts zu tun.
   */
  #replace({ id, versionId }: KnowledgeRun): void {
    const status = this.#store.claims.run(id)?.status
    if (status !== 'wartet' && status !== 'laeuft') return
    this.#log(`Wissen: Lauf ${id} passt nicht mehr zum Text und beginnt neu`)
    this.#begins(versionId, true)
  }

  #begin(run: KnowledgeRun, controller: AbortController): Work {
    const { signal } = controller
    const model = this.#model
    let usage = { ...NO_USAGE }
    const count = (tokens: { inputTokens: number; outputTokens: number }, started: number) => {
      usage = {
        inputTokens: usage.inputTokens + tokens.inputTokens,
        outputTokens: usage.outputTokens + tokens.outputTokens,
        durationMs: usage.durationMs + performance.now() - started,
      }
    }
    return {
      run,
      signal,
      spent() {
        const before = usage
        usage = { ...NO_USAGE }
        return before
      },
      model: {
        name: model.name,
        generate: async (request, requestSignal) => {
          await this.#quiet(signal)
          // Auch ohne Hinweis von außen kein Aufruf mehr für ein gelöschtes Dokument.
          if (!signal.aborted && !this.#isRunning(run.id)) controller.abort()
          if (signal.aborted) {
            throw new StructuredModelError('abgebrochen', `${model.name}: abgebrochen`, NO_TOKENS)
          }
          const started = performance.now()
          try {
            const result = await model.generate(request, requestSignal)
            count(result.usage, started)
            return result
          } catch (error) {
            count(error instanceof StructuredModelError ? error.usage : NO_TOKENS, started)
            throw error
          }
        },
      },
    }
  }

  /** Endet auch beim Abbruch, selbst wenn die Frage noch läuft. */
  async #quiet(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return
    const aborted = Promise.withResolvers<void>()
    const onAbort = () => aborted.resolve()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      await Promise.race([this.#waitForQuiet(signal), aborted.promise])
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  // --- Schritt „erschließen“ ---

  #splitText(documentTextId: string) {
    const document = this.#store.documentText(documentTextId)
    if (!document) throw new LostRun()
    const { title, text, boxes } = document
    return {
      // Ein Dokumentdatum speichert der Import nicht.
      document: { title, text, date: null },
      split: {
        text,
        passages: this.#store.claims.passages(documentTextId),
        ignored: runningLines(text, boxes),
      },
    }
  }

  /** Fertiger Lauf der vorigen Fassung. */
  #previousRun(versionId: string): KnowledgeRun | null {
    const previous = this.#store.previousVersion(versionId)
    const run = previous && this.#store.claims.currentRun(previous.id)
    return run?.status === 'fertig' ? run : null
  }

  async #extract(work: Work): Promise<CarryOver<StoredClaim> | null> {
    const { claims } = this.#store
    const { run, model, signal, spent } = work
    keep(claims.beginStep(run.id, run.step))
    const { document, split } = this.#splitText(run.documentTextId)
    const carryFrom = (basis: KnowledgeRun) =>
      carryOver(split, this.#splitText(basis.documentTextId).split, claims.claimsOfRun(basis.id))

    let { conditions } = run
    let carry: CarryOver<StoredClaim> | null = null
    if (conditions) {
      const basis = run.basisId === null ? null : claims.run(run.basisId)
      carry = basis && carryFrom(basis)
    } else {
      const previous = this.#previousRun(run.versionId)
      const fits = previous?.model === run.model && previous.prompt === run.prompt
      const basis = fits ? previous : null
      const before = basis?.conditions ?? null
      carry = basis && before && carryFrom(basis)
      const moved = carry?.identical && before ? moveConditions(before, split.text) : null
      conditions =
        moved ?? (await findConditions(model, document, split.passages, signal)).conditions
      signal.throwIfAborted()
      // Eine Bedingung gilt für jede Stelle: Ändert sie sich, ist keine Passage mehr unverändert.
      if (!before || !sameConditions(conditions, before)) carry = null
      keep(claims.saveConditions(run.id, conditions, carry && basis ? basis.id : null, spent()))
    }

    const open = claims.openPassages(run.id)
    // Der Abgleich hatte schon begonnen, danach kamen Passagen dazu.
    if (run.step === 'abgleichen' && open.length > 0) throw new LostRun()
    for (const passage of open) {
      await setImmediate()
      signal.throwIfAborted()
      const carried = carry?.passages.get(passage.start)
      if (carried) {
        const unchanged = carried.map(({ claim, start, end }) => ({
          ...claim,
          start,
          end,
          carriedFrom: claim.id,
        }))
        keep(
          claims.saveClaims(run.id, passage, { claims: unchanged, rejected: 0, usage: NO_USAGE }),
        )
        continue
      }
      const found = await extractClaims(model, document, passage, conditions, signal)
      signal.throwIfAborted()
      const rejected = found.discarded.length
      keep(claims.saveClaims(run.id, passage, { claims: found.claims, rejected, usage: spent() }))
    }
    return carry
  }

  // --- Schritt „abgleichen“ ---

  async #reconcile(work: Work, carry: CarryOver<StoredClaim> | null): Promise<void> {
    const { claims } = this.#store
    const { run, model, signal, spent } = work
    signal.throwIfAborted()
    keep(claims.beginStep(run.id, 'abgleichen', carry ? (range) => carry.locate(range) : undefined))
    const readDocuments = this.#documentReader(run.notebookId)
    const similarity = this.#similarity()
    for (;;) {
      await setImmediate()
      signal.throwIfAborted()
      // Vor jeder Aussage neu: Der vorige Abgleich und der Nutzer ändern den Bestand.
      const own = claims.claimsOfRun(run.id)
      const claim = own.find((c) => !c.reconciled)
      if (!claim) return
      const { claims: reconciled, relations } = claims.stock(run.id)
      const stock = [...reconciled.filter((c) => c.runId !== run.id), ...own]
      const documents = readDocuments()
      const result = await reconcileClaim(
        model,
        { claim, stock, documents, relations, similarity },
        signal,
      )
      signal.throwIfAborted()
      keep(claims.saveReconciliation(run.id, claim.id, { ...result, usage: spent() }))
    }
  }

  /** Unveränderte Dokumente behalten ihr Objekt: Daran hängen Zwischenergebnisse der Auswahl. */
  #documentReader(notebookId: string): () => RelateDocuments {
    const { claims } = this.#store
    const known = new Map<string, { key: string; document: RelateDocument }>()
    return () =>
      new Map(
        claims.documents(notebookId).map(({ documentTextId, title, text }) => {
          const passages = claims.passages(documentTextId)
          const key = JSON.stringify([title, passages])
          const before = known.get(documentTextId)
          if (before?.key === key) return [documentTextId, before.document]
          const document = { title, date: null, text, passages }
          known.set(documentTextId, { key, document })
          return [documentTextId, document]
        }),
      )
  }

  #similarity(): Similarity {
    const known = new Map<string, Map<number, Float32Array>>()
    const vectorOf = (documentTextId: string, start: number) => {
      const vectors =
        known.get(documentTextId) ?? this.#store.vectors(documentTextId, this.#embeddingModel)
      known.set(documentTextId, vectors)
      return vectors.get(start)
    }
    return (a, b) => {
      const x = vectorOf(a.documentTextId, a.passageStart)
      const y = vectorOf(b.documentTextId, b.passageStart)
      return x && y ? cosine(x, y) : null
    }
  }

  /** Aussagen der vorigen Fassung ohne Gegenstück: Sagt die neue sie wirklich nicht mehr? */
  async #recheck({ run, model, signal, spent }: Work): Promise<void> {
    const { claims } = this.#store
    const previous = this.#previousRun(run.versionId)
    if (!previous) return
    const { ignored } = this.#splitText(previous.documentTextId).split
    const supported = (runId: string) =>
      claims.claimsOfRun(runId).filter((c) => c.supported !== 'nein')
    const before = supported(previous.id)
    const { relations } = claims.stock(run.id)
    const missing = new Set(pairVersions(supported(run.id), before, relations).missing)
    const done = claims.rechecks(run.id)
    const open = before.filter(
      (c) =>
        missing.has(c.id) &&
        !done.has(c.id) &&
        // Fassungsnummer und Datum in Kopf- und Fußzeilen sind kein Wissen, siehe `carryOver`.
        !ignored.some((line) => c.start < line.end && line.start < c.end),
    )
    const { document, split } = this.#splitText(run.documentTextId)
    for (let i = 0; i < open.length; i += RECHECK_BATCH) {
      const batch = open.slice(i, i + RECHECK_BATCH)
      const results = await recheckClaims(model, document, split.passages, batch, signal)
      signal.throwIfAborted()
      keep(claims.saveRechecks(run.id, results, spent()))
    }
  }
}
