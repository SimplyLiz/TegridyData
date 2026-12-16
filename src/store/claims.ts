import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { TextRange } from '../citations/verify.ts'
import type { Condition, ExtractedClaim } from '../claims/extract.ts'
import type {
  Decision,
  Modality,
  Relation,
  RelationKind,
  State,
  StateInput,
  Supported,
} from '../claims/state.ts'
import type { FileKind } from '../shared/api.ts'
import type { ClaimSnapshot, KnowledgeStatus, KnowledgeStep } from '../shared/knowledge.ts'
import { titleOfVersion, VERSION_TITLE } from './title.ts'
import { transaction } from './transaction.ts'

export interface StoredClaim extends ExtractedClaim {
  id: string
  runId: string
  documentTextId: string
  versionId: string
  /** Beginn der Passage, aus der die Aussage stammt. */
  passageStart: number
  /** Schritt „abgleichen“ ist für diese Aussage abgeschlossen. */
  reconciled: boolean
  /** Aussage der vorigen Fassung, von der sie wörtlich übernommen ist. */
  carriedFrom: string | null
}

/** Eine neue Aussage; `carriedFrom` nur, wenn sie aus der Grundlage des Laufs übernommen ist. */
export type NewClaim = ExtractedClaim & { carriedFrom?: string }

export interface KnowledgeRun {
  id: string
  documentTextId: string
  versionId: string
  notebookId: string
  step: KnowledgeStep
  status: KnowledgeStatus
  /** Passagen beim Erschließen, Aussagen beim Abgleichen. */
  done: number
  total: number
  error: string | null
  retryable: boolean
  model: string
  prompt: string
  inputTokens: number
  outputTokens: number
  durationMs: number
  /** null: noch nicht gesucht. */
  conditions: Condition[] | null
  /** Lauf der vorigen Fassung, dessen unveränderte Passagen übernommen werden. */
  basisId: string | null
}

/** Text einer Fassung, wie ihn das Wissen braucht. */
export interface KnowledgeDocument {
  documentTextId: string
  versionId: string
  sourceId: string
  title: string
  kind: FileKind
  parser: string
  text: string
  selected: boolean
}

export type Recheck = 'ja' | 'nein' | 'unklar'

export interface StoredRelation {
  id: string
  a: string
  b: string
  kind: RelationKind
  question: string | null
  /** Ohne Belege aus gelöschten Quellen. */
  evidence: Evidence[]
}

/** Wortlaut beim Entscheiden. `sourceId` dient nur der Suche nach Kandidaten. */
export type StoredSnapshot = ClaimSnapshot & { sourceId: string }

export interface StoredDecision {
  id: string
  kind: 'verworfen' | 'vorrang'
  sides: [StoredSnapshot, StoredSnapshot]
  reason: string | null
  createdAt: string
  revoked: boolean
}

/** Worauf eine Antwort beruhte. */
export interface AnswerTrace {
  found: Evidence[]
  /** Zustand der zitierten Aussagen beim Antworten, nach Zitat. */
  cited: { citationId: string; claimId: string; state: State }[]
}

/** Verbrauch eines oder mehrerer Aufrufe, wird im Lauf aufsummiert. */
export interface RunUsage {
  inputTokens: number
  outputTokens: number
  durationMs: number
}

export interface OpenPassage {
  start: number
  end: number
  hash: string
  headings: string[]
  text: string
}

export interface Evidence {
  documentTextId: string
  start: number
  end: number
}

export type NewRelation = {
  a: string
  b: string
  /** Offene Klärungsfrage. */
  question: string | null
  /** Pflicht bei `löst ab` und `vereinbar`. Darf aus einem dritten Dokument stammen. */
  evidence: readonly Evidence[]
} & (
  | { kind: Exclude<RelationKind, 'löst ab'> }
  /** `a` löst `b` ab. */
  | { kind: 'löst ab'; extent: 'ganz' | 'teilweise' }
)

export interface Reconciliation {
  /** Alles, was der Abgleich dieser Aussage ergab, auch Klärungen zwischen anderen Aussagen. */
  relations: readonly NewRelation[]
  /** Ergebnis der Gegenprüfung. */
  supported?: readonly { claimId: string; supported: Supported }[]
  usage: RunUsage
}

export type NewDecision = {
  reason: string | null
  /** Relationen, die dem Nutzer beim Entscheiden angezeigt wurden. */
  knownRelationIds: readonly string[]
} & (
  | { kind: 'verworfen'; claimIds: readonly [string, string] }
  | { kind: 'vorrang'; preferredId: string; otherId: string }
)

/** Steht für eine gelöschte Aussage oder Fassung. Keine ID, denn die sind UUIDs. */
const DELETED = 'gelöscht'

const REPLACED = 'Durch einen neuen Lauf ersetzt.'

/**
 * Maßgeblicher Lauf je Fassung eines Notebooks: der letzte fertige, sonst der letzte. So bleibt das
 * bisherige Wissen gültig, bis ein neuer Lauf ganz durch ist. Parameter: Notebook.
 */
const CURRENT_RUNS = `
  SELECT id FROM (
    SELECT k.id, row_number() OVER (
      PARTITION BY d.version_id ORDER BY k.status = 'fertig' DESC, k.seq DESC) AS place
    FROM knowledge_run k
    JOIN document_text d ON d.id = k.document_text_id
    JOIN source_version v ON v.id = d.version_id
    JOIN source s ON s.id = v.source_id
    WHERE s.notebook_id = ?)
  WHERE place = 1`

/** Letzter Lauf je Fassung, ob fertig oder nicht. Parameter: Notebook. */
const LATEST_RUNS = `
  SELECT id FROM (
    SELECT k.id, row_number() OVER (PARTITION BY d.version_id ORDER BY k.seq DESC) AS place
    FROM knowledge_run k
    JOIN document_text d ON d.id = k.document_text_id
    JOIN source_version v ON v.id = d.version_id
    JOIN source s ON s.id = v.source_id
    WHERE s.notebook_id = ?)
  WHERE place = 1`

const SELECT_RUN = `
  SELECT k.*, d.version_id, s.notebook_id FROM knowledge_run k
  JOIN document_text d ON d.id = k.document_text_id
  JOIN source_version v ON v.id = d.version_id
  JOIN source s ON s.id = v.source_id`

const SELECT_CLAIM = `
  SELECT c.*, k.document_text_id, d.version_id FROM claim c
  JOIN knowledge_run k ON k.id = c.run_id
  JOIN document_text d ON d.id = k.document_text_id`

/** Passagen des Laufs `k`, für die es noch keinen Fortschritt gibt. */
const OPEN_PASSAGE = `p.document_text_id = k.document_text_id AND NOT EXISTS (
  SELECT 1 FROM knowledge_passage done WHERE done.run_id = k.id AND done.start = p.start
    AND done."end" = p."end" AND done.hash = p.hash)`

type Row = Record<string, unknown>

function toRun(row: Row): KnowledgeRun {
  return {
    id: row.id as string,
    documentTextId: row.document_text_id as string,
    versionId: row.version_id as string,
    notebookId: row.notebook_id as string,
    step: row.step as KnowledgeStep,
    status: row.status as KnowledgeStatus,
    done: row.done as number,
    total: row.total as number,
    error: row.error as string | null,
    retryable: row.retryable === 1,
    model: row.model as string,
    prompt: row.prompt as string,
    inputTokens: row.input_tokens as number,
    outputTokens: row.output_tokens as number,
    durationMs: row.duration_ms as number,
    conditions: row.conditions === null ? null : JSON.parse(row.conditions as string),
    basisId: row.basis_id as string | null,
  }
}

function toClaim(row: Row): StoredClaim {
  return {
    id: row.id as string,
    runId: row.run_id as string,
    documentTextId: row.document_text_id as string,
    versionId: row.version_id as string,
    passageStart: row.passage_start as number,
    subject: row.subject as string,
    attribute: row.attribute as string,
    value: row.value as string,
    unit: row.unit as string | null,
    basis: row.basis as string | null,
    negated: row.negated === 1,
    modality: row.modality as Modality,
    scope: row.scope as string | null,
    period: row.period as string | null,
    start: row.start as number,
    end: row.end as number,
    supported: row.supported as Supported,
    reconciled: row.reconciled === 1,
    carriedFrom: row.carried_from as string | null,
  }
}

/**
 * SQL für Aussagen, Relationen und Entscheidungen, auf der Verbindung des Store.
 *
 * Schreibzugriffe eines Laufs geben false zurück, wenn er nicht mehr läuft: Quelle gelöscht, durch
 * einen neuen Lauf ersetzt oder Text neu zerlegt. Das ist kein Fehler, der Aufrufer hört nur auf.
 */
export class ClaimStore {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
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

  #bumpRevision(notebookId: string): void {
    this.#run('UPDATE notebook SET revision = revision + 1 WHERE id = ?', notebookId)
  }

  // --- Läufe ---

  run(id: string): KnowledgeRun | null {
    const row = this.#get(`${SELECT_RUN} WHERE k.id = ?`, id)
    return row ? toRun(row) : null
  }

  /**
   * Gibt den letzten Lauf des Texts zurück, wenn er zum Stand von Modell und Prompt und zur
   * heutigen Zerlegung passt, sonst einen neuen. Ein gescheiterter bleibt gescheitert, bis
   * `retryRun` ihn fortsetzt. `fresh` beginnt immer neu. null, wenn es den Text nicht mehr gibt.
   */
  startRun(
    documentTextId: string,
    { model, prompt }: { model: string; prompt: string },
    fresh = false,
  ): KnowledgeRun | null {
    return transaction(this.#db, () => {
      const row = this.#get(
        `${SELECT_RUN} WHERE k.document_text_id = ? ORDER BY k.seq DESC LIMIT 1`,
        documentTextId,
      )
      const last = row ? toRun(row) : null
      if (
        !fresh &&
        last?.model === model &&
        last.prompt === prompt &&
        this.#isIntact(last.id) &&
        this.#isLatest(last) &&
        (last.status !== 'fertig' || this.#openPassageCount(last.id) === 0)
      ) {
        return last
      }
      const document = this.#get(
        `SELECT d.version_id, s.notebook_id FROM document_text d
         JOIN source_version v ON v.id = d.version_id JOIN source s ON s.id = v.source_id
         WHERE d.id = ?`,
        documentTextId,
      )
      if (!document) return null
      const notebookId = document.notebook_id as string
      const before = this.#currentClaimCount(notebookId)
      this.#run(
        `UPDATE knowledge_run SET status = 'fehler', error = ?, retryable = 0
         WHERE status <> 'fertig'
           AND document_text_id IN (SELECT id FROM document_text WHERE version_id = ?)`,
        REPLACED,
        document.version_id as string,
      )
      const id = randomUUID()
      this.#run(
        `INSERT INTO knowledge_run (id, document_text_id, model, prompt, total)
         VALUES (?, ?, ?, ?, (SELECT count(*) FROM passage WHERE document_text_id = ?))`,
        id,
        documentTextId,
        model,
        prompt,
        documentTextId,
      )
      // Aussagen eines unfertigen Laufs, den es ohne fertigen Vorgänger gab, zählen nicht mehr.
      if (this.#currentClaimCount(notebookId) !== before) this.#bumpRevision(notebookId)
      return this.run(id)
    })
  }

  /** Beim Start des Programms: Unterbrochene Läufe warten wieder. */
  requeueRuns(): void {
    this.#run(`UPDATE knowledge_run SET status = 'wartet' WHERE status = 'laeuft'`)
  }

  /** Nächster wartender Lauf über alle Notebooks, ältester zuerst. */
  nextRun(): KnowledgeRun | null {
    const row = this.#get(`${SELECT_RUN} WHERE k.status = 'wartet' ORDER BY k.seq LIMIT 1`)
    return row ? toRun(row) : null
  }

  /** Fassungen, die schon durchsuchbar waren, älteste zuerst, auch abgewählte. */
  searchableVersions(): string[] {
    return this.#all(
      `SELECT v.id FROM source_version v JOIN import_run r ON r.version_id = v.id
       WHERE r.published = 1 ORDER BY v.seq`,
    ).map((row) => row.id as string)
  }

  latestRun(versionId: string): KnowledgeRun | null {
    const row = this.#get(
      `${SELECT_RUN} WHERE d.version_id = ? ORDER BY k.seq DESC LIMIT 1`,
      versionId,
    )
    return row ? toRun(row) : null
  }

  /** Der letzte Lauf jeder Fassung des Notebooks. */
  latestRuns(notebookId: string): KnowledgeRun[] {
    return this.#all(`${SELECT_RUN} WHERE k.id IN (${LATEST_RUNS}) ORDER BY k.seq`, notebookId).map(
      toRun,
    )
  }

  /** Maßgeblicher Lauf der Fassung, dessen Aussagen gelten. */
  currentRun(versionId: string): KnowledgeRun | null {
    const row = this.#get(
      `${SELECT_RUN} WHERE d.version_id = ? ORDER BY k.status = 'fertig' DESC, k.seq DESC LIMIT 1`,
      versionId,
    )
    return row ? toRun(row) : null
  }

  /** Bedingungen für das ganze Dokument und, falls sie gleich blieben, die Grundlage des Laufs. */
  saveConditions(
    runId: string,
    conditions: readonly Condition[],
    basisId: string | null,
    usage: RunUsage,
  ): boolean {
    return transaction(this.#db, () => {
      if (!this.#running(runId)) return false
      this.#run(
        'UPDATE knowledge_run SET conditions = ?, basis_id = ? WHERE id = ?',
        JSON.stringify(conditions),
        basisId,
        runId,
      )
      this.addUsage(runId, usage)
      return true
    })
  }

  /**
   * Beginnt den Schritt oder setzt ihn fort. Abgleichen setzt voraus, dass alles erschlossen ist.
   * `locate` findet eine Stelle der Grundlage im neuen Text. Damit übernimmt der Wechsel zum
   * Abgleichen auch die Relationen der übernommenen Aussagen, genau einmal.
   */
  beginStep(
    runId: string,
    step: KnowledgeStep,
    locate?: (range: TextRange) => TextRange | null,
  ): boolean {
    return transaction(this.#db, () => {
      const run = this.run(runId)
      if (!run || (run.status !== 'wartet' && run.status !== 'laeuft')) return false
      if (!this.#isIntact(runId)) return false
      if (step === 'abgleichen' && this.#openPassageCount(runId) > 0) {
        throw new Error('Es sind noch nicht alle Passagen erschlossen')
      }
      if (step === 'abgleichen' && run.step === 'erschliessen' && locate) {
        this.#adoptRelations(run, locate)
      }
      this.#run(`UPDATE knowledge_run SET step = ?, status = 'laeuft' WHERE id = ?`, step, runId)
      this.#updateProgress(runId)
      return true
    })
  }

  /**
   * Übernommene Aussagen sind schon abgeglichen: Ihre Relationen gelten für die neue Fassung weiter,
   * Belegstellen in der alten Fassung wandern mit. Ist eine davon im neuen Text nicht mehr zu finden,
   * wird die Aussage neu abgeglichen.
   */
  #adoptRelations(run: KnowledgeRun, locate: (range: TextRange) => TextRange | null): void {
    const basis = run.basisId === null ? null : this.run(run.basisId)
    // Nach einem Wechsel des Laufs kennen spätere Dokumente die alten Aussagen nicht mehr.
    if (!basis || !this.#isCurrent(basis)) return
    const carried = new Map<string, string[]>()
    for (const { id, carriedFrom } of this.claimsOfRun(run.id)) {
      if (carriedFrom === null) continue
      carried.set(carriedFrom, [...(carried.get(carriedFrom) ?? []), id])
    }
    const inBasis = new Set(this.claimsOfRun(basis.id).map((c) => c.id))
    const runs = JSON.stringify(this.#stockRuns(run))
    const rows = this.#all(
      `WITH stock AS (SELECT value AS id FROM json_each(?))
       SELECT r.* FROM relation r JOIN claim a ON a.id = r.a_id JOIN claim b ON b.id = r.b_id
       WHERE a.run_id IN (SELECT id FROM stock) AND b.run_id IN (SELECT id FROM stock)
         AND (r.run_id IS NULL OR r.run_id IN (SELECT id FROM stock))
         AND (a.run_id = ? OR b.run_id = ? OR EXISTS (SELECT 1 FROM relation_evidence e
           WHERE e.relation_id = r.id AND e.document_text_id = ?))
       ORDER BY r.seq`,
      runs,
      basis.id,
      basis.id,
      basis.documentTextId,
    )
    const stale = new Set<string>()
    const copies = rows.flatMap((row) => {
      const ends = [row.a_id as string, row.b_id as string] as const
      const evidence = this.#all(
        'SELECT * FROM relation_evidence WHERE relation_id = ? ORDER BY seq',
        row.id as string,
      ).map((e) => {
        const range = { start: e.start as number, end: e.end as number }
        const documentTextId = e.document_text_id as string | null
        if (documentTextId !== basis.documentTextId) return { documentTextId, ...range }
        const moved = locate(range)
        return moved && { documentTextId: run.documentTextId, ...moved }
      })
      const complete = evidence.filter((e) => e !== null)
      if (complete.length === evidence.length) return [{ row, ends, evidence: complete }]
      for (const end of ends) for (const id of carried.get(end) ?? []) stale.add(id)
      return []
    })
    const successors = (id: string) =>
      inBasis.has(id) ? (carried.get(id) ?? []).filter((c) => !stale.has(c)) : [id]
    for (const { row, ends, evidence } of copies) {
      for (const a of successors(ends[0])) {
        for (const b of successors(ends[1])) {
          if (a !== b) this.#copyRelation(run.id, a, b, row, evidence)
        }
      }
    }
    for (const [from, ids] of carried) {
      for (const id of ids) {
        this.#copyRelation(run.id, id, from, { kind: 'gleich', extent: null, question: null }, [])
        if (stale.has(id)) continue
        this.#run(
          `UPDATE claim SET reconciled = 1, supported = (SELECT supported FROM claim WHERE id = ?)
           WHERE id = ?`,
          from,
          id,
        )
      }
    }
  }

  #copyRelation(
    runId: string,
    a: string,
    b: string,
    { kind, extent, question }: Row,
    evidence: readonly { documentTextId: string | null; start: number; end: number }[],
  ): void {
    const id = randomUUID()
    this.#run(
      `INSERT INTO relation (id, run_id, a_id, b_id, kind, extent, question)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      runId,
      a,
      b,
      kind as string,
      extent as string | null,
      question as string | null,
    )
    for (const { documentTextId, start, end } of evidence) {
      this.#run(
        `INSERT INTO relation_evidence (relation_id, document_text_id, start, "end")
         VALUES (?, ?, ?, ?)`,
        id,
        documentTextId,
        start,
        end,
      )
    }
  }

  /**
   * Läufe, gegen die abgeglichen wird: der maßgebliche und der letzte jeder anderen Fassung. Der letzte
   * zählt auch unfertig mit, sonst fehlten nach seiner Wiederholung Paare.
   */
  #stockRuns(run: KnowledgeRun): string[] {
    return this.#all(
      `SELECT k.id FROM knowledge_run k JOIN document_text d ON d.id = k.document_text_id
       WHERE d.version_id <> ? AND (k.id IN (${CURRENT_RUNS}) OR k.id IN (${LATEST_RUNS}))`,
      run.versionId,
      run.notebookId,
      run.notebookId,
    ).map((row) => row.id as string)
  }

  failRun(runId: string, error: string, retryable: boolean): boolean {
    return (
      this.#run(
        `UPDATE knowledge_run SET status = 'fehler', error = ?, retryable = ?
         WHERE id = ? AND status IN ('wartet', 'laeuft')`,
        error,
        Number(retryable),
        runId,
      ) > 0
    )
  }

  /**
   * Setzt beim gescheiterten Schritt wieder an, Gespeichertes bleibt. false, wenn nichts gescheitert
   * ist oder der Lauf nicht mehr zum Text passt; dann hilft `startRun`.
   */
  retryRun(runId: string): boolean {
    return transaction(this.#db, () => {
      const run = this.run(runId)
      if (run?.status !== 'fehler' || !this.#isLatest(run) || !this.#isIntact(runId)) return false
      this.#run(
        `UPDATE knowledge_run SET status = 'wartet', error = NULL, retryable = 0 WHERE id = ?`,
        runId,
      )
      return true
    })
  }

  /** Abschluss. Ab hier gilt das Wissen dieses Laufs statt dem des vorigen. */
  finishRun(runId: string): boolean {
    return transaction(this.#db, () => {
      const run = this.#running(runId)
      if (!run) return false
      if (
        run.step !== 'abgleichen' ||
        this.#openPassageCount(runId) > 0 ||
        this.#get('SELECT 1 FROM claim WHERE run_id = ? AND reconciled = 0', runId)
      ) {
        throw new Error('Der Lauf ist noch nicht vollständig')
      }
      const wasCurrent = this.#isCurrent(run)
      this.#run(`UPDATE knowledge_run SET status = 'fertig' WHERE id = ?`, runId)
      if (!wasCurrent) this.#bumpRevision(run.notebookId)
      return true
    })
  }

  /** Für Aufrufe ohne gespeichertes Ergebnis, etwa gescheiterte. Sonst geht der Verbrauch mit. */
  addUsage(runId: string, usage: RunUsage): boolean {
    return (
      this.#run(
        `UPDATE knowledge_run SET input_tokens = input_tokens + ?,
           output_tokens = output_tokens + ?, duration_ms = duration_ms + ? WHERE id = ?`,
        usage.inputTokens,
        usage.outputTokens,
        Math.round(usage.durationMs),
        runId,
      ) > 0
    )
  }

  /** Der Lauf, wenn er läuft und noch zur Zerlegung passt. */
  #running(runId: string): KnowledgeRun | null {
    const run = this.run(runId)
    return run?.status === 'laeuft' && this.#isIntact(runId) ? run : null
  }

  /** Jede erschlossene Passage gibt es noch genauso. Gleiches Zerlegen ändert daran nichts. */
  #isIntact(runId: string): boolean {
    return !this.#get(
      `SELECT 1 FROM knowledge_passage done JOIN knowledge_run k ON k.id = done.run_id
       WHERE k.id = ? AND NOT EXISTS (
         SELECT 1 FROM passage p WHERE p.document_text_id = k.document_text_id
           AND p.start = done.start AND p."end" = done."end" AND p.hash = done.hash)`,
      runId,
    )
  }

  #isLatest(run: KnowledgeRun): boolean {
    const latest = this.#get(
      `SELECT k.id FROM knowledge_run k JOIN document_text d ON d.id = k.document_text_id
       WHERE d.version_id = ? ORDER BY k.seq DESC LIMIT 1`,
      run.versionId,
    )
    return latest?.id === run.id
  }

  #isCurrent(run: KnowledgeRun): boolean {
    return !!this.#get(`SELECT 1 WHERE ? IN (${CURRENT_RUNS})`, run.id, run.notebookId)
  }

  #currentClaimCount(notebookId: string): number {
    return this.#get(
      `SELECT count(*) AS n FROM claim WHERE run_id IN (${CURRENT_RUNS})`,
      notebookId,
    )?.n as number
  }

  #openPassageCount(runId: string): number {
    return this.#get(
      `SELECT count(*) AS n FROM knowledge_run k JOIN passage p ON ${OPEN_PASSAGE} WHERE k.id = ?`,
      runId,
    )?.n as number
  }

  #updateProgress(runId: string): void {
    this.#run(
      `UPDATE knowledge_run SET
         done = CASE step
           WHEN 'erschliessen' THEN (SELECT count(*) FROM knowledge_passage WHERE run_id = id)
           ELSE (SELECT count(*) FROM claim c WHERE c.run_id = knowledge_run.id AND reconciled = 1)
         END,
         total = CASE step
           WHEN 'erschliessen' THEN (SELECT count(*) FROM passage p
             WHERE p.document_text_id = knowledge_run.document_text_id)
           ELSE (SELECT count(*) FROM claim c WHERE c.run_id = knowledge_run.id)
         END
       WHERE id = ?`,
      runId,
    )
  }

  // --- Schritt „erschließen“ ---

  /** Noch nicht erschlossene Passagen in der Reihenfolge des Dokuments. */
  openPassages(runId: string): OpenPassage[] {
    const text = this.#get(
      `SELECT d.text FROM knowledge_run k JOIN document_text d ON d.id = k.document_text_id
       WHERE k.id = ?`,
      runId,
    )?.text as string | undefined
    if (text === undefined) return []
    return this.#all(
      `SELECT p.start, p."end", p.hash, p.headings
       FROM knowledge_run k JOIN passage p ON ${OPEN_PASSAGE} WHERE k.id = ? ORDER BY p.start`,
      runId,
    ).map((row) => ({
      start: row.start as number,
      end: row.end as number,
      hash: row.hash as string,
      headings: JSON.parse(row.headings as string),
      text: text.slice(row.start as number, row.end as number),
    }))
  }

  /** Alles zu einer Passage in einer Transaktion. Auch ohne Aussagen ist sie danach erledigt. */
  saveClaims(
    runId: string,
    passage: Pick<OpenPassage, 'start' | 'end' | 'hash'>,
    result: { claims: readonly NewClaim[]; rejected: number; usage: RunUsage },
  ): boolean {
    return transaction(this.#db, () => {
      const run = this.#running(runId)
      if (!run) return false
      const exists = this.#get(
        `SELECT 1 FROM passage WHERE document_text_id = ? AND start = ? AND "end" = ? AND hash = ?`,
        run.documentTextId,
        passage.start,
        passage.end,
        passage.hash,
      )
      if (!exists) return false
      this.#run(
        `INSERT INTO knowledge_passage (run_id, start, "end", hash, rejected)
         VALUES (?, ?, ?, ?, ?)`,
        runId,
        passage.start,
        passage.end,
        passage.hash,
        result.rejected,
      )
      for (const claim of result.claims) {
        if (claim.start < passage.start || claim.end > passage.end) {
          throw new Error('Die Belegstelle liegt außerhalb der Passage')
        }
        this.#run(
          `INSERT INTO claim (id, run_id, passage_start, subject, attribute, value, unit, basis,
             negated, modality, scope, period, start, "end", supported, carried_from)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          randomUUID(),
          runId,
          passage.start,
          claim.subject,
          claim.attribute,
          claim.value,
          claim.unit,
          claim.basis,
          Number(claim.negated),
          claim.modality,
          claim.scope,
          claim.period,
          claim.start,
          claim.end,
          claim.supported,
          claim.carriedFrom ?? null,
        )
      }
      this.addUsage(runId, result.usage)
      this.#updateProgress(runId)
      if (result.claims.length > 0 && this.#isCurrent(run)) this.#bumpRevision(run.notebookId)
      return true
    })
  }

  // --- Schritt „abgleichen“ ---

  claimsOfRun(runId: string): StoredClaim[] {
    return this.#all(`${SELECT_CLAIM} WHERE c.run_id = ? ORDER BY c.seq`, runId).map(toClaim)
  }

  /** Aussagen aus dem maßgeblichen Lauf jeder Fassung, auch abgewählter. */
  claimsOfNotebook(notebookId: string): StoredClaim[] {
    return this.#all(
      `${SELECT_CLAIM} WHERE c.run_id IN (${CURRENT_RUNS}) ORDER BY c.seq`,
      notebookId,
    ).map(toClaim)
  }

  /**
   * Bestand für den Abgleich dieses Laufs: alle schon abgeglichenen Aussagen, auch die abgewählter
   * Fassungen. So wird jedes Paar genau einmal verglichen, von der später abgeglichenen Aussage aus.
   */
  stock(runId: string): { claims: StoredClaim[]; relations: StoredRelation[] } {
    const run = this.run(runId)
    if (!run) return { claims: [], relations: [] }
    const runs = JSON.stringify([...this.#stockRuns(run), runId])
    const claims = this.#all(
      `${SELECT_CLAIM} WHERE c.reconciled = 1 AND c.run_id IN (SELECT value FROM json_each(?))
       ORDER BY c.seq`,
      runs,
    ).map(toClaim)
    const relations = this.#all(
      `WITH stock AS (SELECT value AS id FROM json_each(?))
       SELECT r.* FROM relation r JOIN claim a ON a.id = r.a_id JOIN claim b ON b.id = r.b_id
       WHERE a.run_id IN (SELECT id FROM stock) AND b.run_id IN (SELECT id FROM stock)
         AND (r.run_id IS NULL OR r.run_id IN (SELECT id FROM stock)) ORDER BY r.seq`,
      runs,
    )
    return { claims, relations: this.#toRelations(relations) }
  }

  /** Alle Relationen zwischen Aussagen des Notebooks, die gerade gelten. */
  relationsOfNotebook(notebookId: string): StoredRelation[] {
    return this.#toRelations(
      this.#all(
        `WITH current AS (${CURRENT_RUNS})
         SELECT r.* FROM relation r JOIN claim a ON a.id = r.a_id JOIN claim b ON b.id = r.b_id
         WHERE a.run_id IN (SELECT id FROM current) AND b.run_id IN (SELECT id FROM current)
           AND (r.run_id IS NULL OR r.run_id IN (SELECT id FROM current)) ORDER BY r.seq`,
        notebookId,
      ),
    )
  }

  #toRelations(rows: Row[]): StoredRelation[] {
    const evidence = new Map<string, Evidence[]>()
    for (const row of this.#all(
      `SELECT * FROM relation_evidence WHERE document_text_id IS NOT NULL
         AND relation_id IN (SELECT value FROM json_each(?)) ORDER BY seq`,
      JSON.stringify(rows.map((row) => row.id)),
    )) {
      const list = evidence.get(row.relation_id as string) ?? []
      evidence.set(row.relation_id as string, list)
      list.push({
        documentTextId: row.document_text_id as string,
        start: row.start as number,
        end: row.end as number,
      })
    }
    return rows.map((row) => ({
      id: row.id as string,
      a: row.a_id as string,
      b: row.b_id as string,
      kind: row.kind as RelationKind,
      question: row.question as string | null,
      evidence: evidence.get(row.id as string) ?? [],
    }))
  }

  documents(notebookId: string): KnowledgeDocument[] {
    return this.#all(
      `SELECT d.id, d.version_id, d.parser, d.text, s.id AS source_id, ${VERSION_TITLE}, v.kind, v.selected
       FROM document_text d JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id WHERE s.notebook_id = ? ORDER BY v.seq, d.rowid`,
      notebookId,
    ).map((row) => ({
      documentTextId: row.id as string,
      versionId: row.version_id as string,
      sourceId: row.source_id as string,
      title: titleOfVersion(row),
      kind: row.kind as FileKind,
      parser: row.parser as string,
      text: row.text as string,
      selected: row.selected === 1,
    }))
  }

  passages(documentTextId: string): { start: number; end: number; headings: string[] }[] {
    return this.#all(
      'SELECT start, "end", headings FROM passage WHERE document_text_id = ? ORDER BY start',
      documentTextId,
    ).map((row) => ({
      start: row.start as number,
      end: row.end as number,
      headings: JSON.parse(row.headings as string),
    }))
  }

  saveRechecks(runId: string, results: ReadonlyMap<string, Recheck>, usage: RunUsage): boolean {
    return transaction(this.#db, () => {
      if (!this.#running(runId)) return false
      for (const [claimId, result] of results) {
        this.#run(
          `INSERT OR REPLACE INTO claim_recheck (run_id, claim_id, result)
           SELECT ?, id, ? FROM claim WHERE id = ?`,
          runId,
          result,
          claimId,
        )
      }
      this.addUsage(runId, usage)
      return true
    })
  }

  rechecks(runId: string): Map<string, Recheck> {
    return new Map(
      this.#all('SELECT claim_id, result FROM claim_recheck WHERE run_id = ?', runId).map((row) => [
        row.claim_id as string,
        row.result as Recheck,
      ]),
    )
  }

  /** Alles zum Abgleich einer Aussage des Laufs in einer Transaktion, danach ist sie erledigt. */
  saveReconciliation(runId: string, claimId: string, result: Reconciliation): boolean {
    return transaction(this.#db, () => {
      const run = this.#running(runId)
      if (!run) return false
      const marked = this.#run(
        'UPDATE claim SET reconciled = 1 WHERE id = ? AND run_id = ? AND reconciled = 0',
        claimId,
        runId,
      )
      if (run.step !== 'abgleichen' || marked === 0) {
        throw new Error('Die Aussage steht in diesem Lauf nicht zum Abgleich an')
      }
      let changed = this.#isCurrent(run)
      for (const { claimId: id, supported } of result.supported ?? []) {
        if (!this.#claimSide(run.notebookId, id)) continue
        const updated = this.#run(
          'UPDATE claim SET supported = ? WHERE id = ? AND supported <> ?',
          supported,
          id,
          supported,
        )
        if (updated > 0) changed = true
      }
      for (const relation of result.relations) this.#insertRelation(run, relation)
      this.addUsage(runId, result.usage)
      this.#updateProgress(runId)
      if (changed) this.#bumpRevision(run.notebookId)
      return true
    })
  }

  /** Ist eine Seite oder Belegquelle während des Modellaufrufs gelöscht worden, entfällt sie. */
  #insertRelation(run: KnowledgeRun, relation: NewRelation): void {
    const { a, b, kind, evidence } = relation
    if ((kind === 'löst ab' || kind === 'vereinbar') && evidence.length === 0) {
      throw new Error(`„${kind}“ braucht eine Belegstelle`)
    }
    if (!this.#claimSide(run.notebookId, a) || !this.#claimSide(run.notebookId, b)) return
    const id = randomUUID()
    this.#run(
      `INSERT INTO relation (id, run_id, a_id, b_id, kind, extent, question)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      run.id,
      a,
      b,
      kind,
      relation.kind === 'löst ab' ? relation.extent : null,
      relation.question,
    )
    for (const { documentTextId, start, end } of evidence) {
      const text = this.#get(
        `SELECT d.text FROM document_text d JOIN source_version v ON v.id = d.version_id
         JOIN source s ON s.id = v.source_id WHERE d.id = ? AND s.notebook_id = ?`,
        documentTextId,
        run.notebookId,
      )?.text as string | undefined
      if (text !== undefined && end > text.length) {
        throw new Error('Die Belegstelle liegt außerhalb des Texts')
      }
      this.#run(
        `INSERT INTO relation_evidence (relation_id, document_text_id, start, "end")
         VALUES (?, ?, ?, ?)`,
        id,
        text === undefined ? null : documentTextId,
        start,
        end,
      )
    }
  }

  /** Eine Aussage des Notebooks mit Titel und Wortlaut. */
  #claimSide(notebookId: string, claimId: string): StoredSnapshot | null {
    const row = this.#get(
      `SELECT c.*, s.id AS source_id, ${VERSION_TITLE}, d.text FROM claim c
       JOIN knowledge_run k ON k.id = c.run_id
       JOIN document_text d ON d.id = k.document_text_id
       JOIN source_version v ON v.id = d.version_id
       JOIN source s ON s.id = v.source_id
       WHERE c.id = ? AND s.notebook_id = ?`,
      claimId,
      notebookId,
    )
    if (!row) return null
    return {
      id: claimId,
      subject: row.subject as string,
      attribute: row.attribute as string,
      value: row.value as string,
      unit: row.unit as string | null,
      basis: row.basis as string | null,
      scope: row.scope as string | null,
      period: row.period as string | null,
      title: titleOfVersion(row),
      quoted: (row.text as string).slice(row.start as number, row.end as number),
      sourceId: row.source_id as string,
    }
  }

  // --- Entscheidungen ---

  /**
   * Gibt die ID zurück; null, wenn es eine der Aussagen im Notebook nicht mehr gibt. `replaces`
   * widerruft die frühere Entscheidung in derselben Transaktion; gilt die nicht mehr, auch null.
   */
  createDecision(
    notebookId: string,
    decision: NewDecision,
    replaces: string | null = null,
  ): string | null {
    const [a, b] =
      decision.kind === 'verworfen' ? decision.claimIds : [decision.preferredId, decision.otherId]
    return transaction(this.#db, () => {
      // Aussagen abgelöster Läufe stehen noch in der Datenbank, aber nicht mehr im Bestand.
      const current = new Set(this.claimsOfNotebook(notebookId).map((c) => c.id))
      if (!current.has(a) || !current.has(b)) return null
      const sideA = this.#claimSide(notebookId, a)
      const sideB = this.#claimSide(notebookId, b)
      if (!sideA || !sideB) return null
      const now = new Date().toISOString()
      if (replaces !== null) {
        const revoked = this.#run(
          `UPDATE decision SET revoked_at = ?
           WHERE id = ? AND notebook_id = ? AND revoked_at IS NULL`,
          now,
          replaces,
          notebookId,
        )
        if (revoked === 0) return null
      }
      const id = randomUUID()
      this.#run(
        `INSERT INTO decision (id, notebook_id, kind, a_id, a_title, a_quoted,
           b_id, b_title, b_quoted, reason, created_at, a_snapshot, b_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        notebookId,
        decision.kind,
        a,
        sideA.title,
        sideA.quoted,
        b,
        sideB.title,
        sideB.quoted,
        decision.reason,
        now,
        JSON.stringify(sideA),
        JSON.stringify(sideB),
      )
      this.#addKnown(id, decision.knownRelationIds)
      this.#bumpRevision(notebookId)
      return id
    })
  }

  /** Auch widerrufene, älteste zuerst. */
  decisions(notebookId: string): StoredDecision[] {
    return this.#all('SELECT * FROM decision WHERE notebook_id = ? ORDER BY seq', notebookId).map(
      (row) => ({
        id: row.id as string,
        kind: row.kind as StoredDecision['kind'],
        sides: [JSON.parse(row.a_snapshot as string), JSON.parse(row.b_snapshot as string)],
        reason: row.reason as string | null,
        createdAt: row.created_at as string,
        revoked: row.revoked_at !== null,
      }),
    )
  }

  notebookOfDecision(id: string): string | null {
    const row = this.#get('SELECT notebook_id FROM decision WHERE id = ?', id)
    return (row?.notebook_id as string | undefined) ?? null
  }

  /** Erneute Bestätigung: hakt ab, was dem Nutzer jetzt angezeigt wurde. false: widerrufen oder weg. */
  confirmDecision(id: string, knownRelationIds: readonly string[]): boolean {
    return transaction(this.#db, () => {
      const row = this.#get(
        'SELECT notebook_id FROM decision WHERE id = ? AND revoked_at IS NULL',
        id,
      )
      if (!row) return false
      if (this.#addKnown(id, knownRelationIds) > 0) this.#bumpRevision(row.notebook_id as string)
      return true
    })
  }

  /** false, wenn es sie nicht gibt oder sie schon widerrufen ist. */
  revokeDecision(id: string): boolean {
    return transaction(this.#db, () => {
      const revoked = this.#run(
        'UPDATE decision SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
        new Date().toISOString(),
        id,
      )
      if (revoked === 0) return false
      const row = this.#get('SELECT notebook_id FROM decision WHERE id = ?', id)
      this.#bumpRevision(row?.notebook_id as string)
      return true
    })
  }

  /** Inzwischen gelöschte Relationen und solche anderer Notebooks fallen heraus. */
  #addKnown(decisionId: string, relationIds: readonly string[]): number {
    let added = 0
    for (const relationId of relationIds) {
      added += this.#run(
        `INSERT OR IGNORE INTO decision_known (decision_id, relation_id)
         SELECT x.id, r.id FROM decision x, relation r
         JOIN claim c ON c.id = r.a_id JOIN knowledge_run k ON k.id = c.run_id
         JOIN document_text d ON d.id = k.document_text_id
         JOIN source_version v ON v.id = d.version_id
         JOIN source s ON s.id = v.source_id AND s.notebook_id = x.notebook_id
         WHERE x.id = ? AND r.id = ?`,
        decisionId,
        relationId,
      )
    }
    return added
  }

  // --- Antworten ---

  /** Spuren aller Antworten eines Chats oder Notebooks, nach Antwort. */
  answerTraces(where: { chatId: string } | { notebookId: string }): Map<string, AnswerTrace> {
    const [messages, param] =
      'chatId' in where
        ? ['SELECT id FROM message WHERE chat_id = ?', where.chatId]
        : [
            `SELECT m.id FROM message m JOIN chat c ON c.id = m.chat_id WHERE c.notebook_id = ?`,
            where.notebookId,
          ]
    const traces = new Map<string, AnswerTrace>()
    for (const row of this.#all(`SELECT id, found FROM message WHERE id IN (${messages})`, param)) {
      traces.set(row.id as string, { found: JSON.parse(row.found as string), cited: [] })
    }
    for (const row of this.#all(
      `SELECT t.message_id, x.* FROM citation_claim x JOIN citation t ON t.id = x.citation_id
       WHERE t.message_id IN (${messages})`,
      param,
    )) {
      traces.get(row.message_id as string)?.cited.push({
        citationId: row.citation_id as string,
        claimId: row.claim_id as string,
        state: row.state as State,
      })
    }
    return traces
  }

  // --- Zustand ---

  /** Eingabe für `computeStates`. */
  stateInput(notebookId: string): StateInput {
    const claims = this.claimsOfNotebook(notebookId)
    const known = new Set(claims.map((c) => c.id))

    const evidence = new Map<string, string[]>()
    for (const row of this.#all(
      `SELECT e.relation_id, d.version_id FROM relation_evidence e
       JOIN relation r ON r.id = e.relation_id
       LEFT JOIN document_text d ON d.id = e.document_text_id
       WHERE r.a_id IN (SELECT id FROM claim WHERE run_id IN (${CURRENT_RUNS})) ORDER BY e.seq`,
      notebookId,
    )) {
      const ids = evidence.get(row.relation_id as string) ?? []
      // Eine gelöschte Quelle ist nie aktiv, damit gilt die Relation nicht mehr als belegt.
      ids.push((row.version_id as string | null) ?? DELETED)
      evidence.set(row.relation_id as string, ids)
    }
    const relations = this.#all(
      `WITH current AS (${CURRENT_RUNS})
       SELECT r.* FROM relation r JOIN claim c ON c.id = r.a_id
       WHERE c.run_id IN (SELECT id FROM current)
         AND (r.run_id IS NULL OR r.run_id IN (SELECT id FROM current)) ORDER BY r.seq`,
      notebookId,
    )
      .filter((row) => known.has(row.b_id as string))
      .map((row): Relation => {
        const base = {
          id: row.id as string,
          a: row.a_id as string,
          b: row.b_id as string,
          evidenceVersionIds: evidence.get(row.id as string) ?? [],
        }
        const kind = row.kind as RelationKind
        return kind === 'löst ab'
          ? { ...base, kind, extent: row.extent as 'ganz' | 'teilweise' }
          : { ...base, kind }
      })

    const knownRelations = new Map<string, string[]>()
    for (const row of this.#all(
      `SELECT k.* FROM decision_known k JOIN decision d ON d.id = k.decision_id
       WHERE d.notebook_id = ? ORDER BY k.relation_id`,
      notebookId,
    )) {
      const ids = knownRelations.get(row.decision_id as string) ?? []
      ids.push(row.relation_id as string)
      knownRelations.set(row.decision_id as string, ids)
    }
    const decisions = this.#all(
      'SELECT * FROM decision WHERE notebook_id = ? ORDER BY seq',
      notebookId,
    ).map((row): Decision => {
      const base = {
        id: row.id as string,
        revoked: row.revoked_at !== null,
        knownRelationIds: knownRelations.get(row.id as string) ?? [],
      }
      const a = (row.a_id as string | null) ?? DELETED
      const b = (row.b_id as string | null) ?? DELETED
      return row.kind === 'verworfen'
        ? { ...base, kind: 'verworfen', claimIds: [a, b] }
        : { ...base, kind: 'vorrang', preferredId: a, otherId: b }
    })

    const selected = this.#all(
      `SELECT v.id FROM source_version v JOIN source s ON s.id = v.source_id
       WHERE s.notebook_id = ? AND v.selected = 1`,
      notebookId,
    )
    return {
      claims,
      activeVersionIds: new Set(selected.map((row) => row.id as string)),
      reconciledClaimIds: new Set(claims.filter((c) => c.reconciled).map((c) => c.id)),
      relations,
      decisions,
    }
  }
}
