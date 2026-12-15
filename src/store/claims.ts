import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  Decision,
  Modality,
  Relation,
  RelationKind,
  StateInput,
  Supported,
} from '../claims/state.ts'
import { transaction } from './transaction.ts'

/** Felder einer Aussage nach docs/architecture/phase-3.md. */
export interface ClaimFields {
  subject: string
  attribute: string
  value: string
  unit: string | null
  basis: string | null
  negated: boolean
  modality: Modality
  scope: string | null
  period: string | null
  /** Wörtliche Belegstelle [start, end) im Dokumenttext, in UTF-16-Einheiten. */
  start: number
  end: number
  supported: Supported
}

export interface StoredClaim extends ClaimFields {
  id: string
  runId: string
  documentTextId: string
  versionId: string
  /** Beginn der Passage, aus der die Aussage stammt. */
  passageStart: number
  /** Schritt „abgleichen“ ist für diese Aussage abgeschlossen. */
  reconciled: boolean
}

export type KnowledgeStep = 'erschliessen' | 'abgleichen'
export type KnowledgeStatus = 'wartet' | 'laeuft' | 'fertig' | 'fehler'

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
   * `retryRun` ihn fortsetzt. null, wenn es den Text nicht mehr gibt.
   */
  startRun(
    documentTextId: string,
    { model, prompt }: { model: string; prompt: string },
  ): KnowledgeRun | null {
    return transaction(this.#db, () => {
      const row = this.#get(
        `${SELECT_RUN} WHERE k.document_text_id = ? ORDER BY k.seq DESC LIMIT 1`,
        documentTextId,
      )
      const last = row ? toRun(row) : null
      if (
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

  /** Nächster wartender Lauf des Notebooks, ältester zuerst. */
  nextRun(notebookId: string): KnowledgeRun | null {
    const row = this.#get(
      `${SELECT_RUN} WHERE s.notebook_id = ? AND k.status = 'wartet' ORDER BY k.seq LIMIT 1`,
      notebookId,
    )
    return row ? toRun(row) : null
  }

  /** Beginnt den Schritt oder setzt ihn fort. Abgleichen setzt voraus, dass alles erschlossen ist. */
  beginStep(runId: string, step: KnowledgeStep): boolean {
    return transaction(this.#db, () => {
      const run = this.run(runId)
      if (!run || (run.status !== 'wartet' && run.status !== 'laeuft')) return false
      if (!this.#isIntact(runId)) return false
      if (step === 'abgleichen' && this.#openPassageCount(runId) > 0) {
        throw new Error('Es sind noch nicht alle Passagen erschlossen')
      }
      this.#run(`UPDATE knowledge_run SET step = ?, status = 'laeuft' WHERE id = ?`, step, runId)
      this.#updateProgress(runId)
      return true
    })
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
    result: { claims: readonly ClaimFields[]; rejected: number; usage: RunUsage },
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
             negated, modality, scope, period, start, "end", supported)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

  /** Titel und Wortlaut einer Aussage des Notebooks. */
  #claimSide(notebookId: string, claimId: string): { title: string; quoted: string } | null {
    const row = this.#get(
      `SELECT s.title, d.text, c.start, c."end" FROM claim c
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
      title: row.title as string,
      quoted: (row.text as string).slice(row.start as number, row.end as number),
    }
  }

  // --- Entscheidungen ---

  /** Gibt die ID zurück; null, wenn es eine der Aussagen im Notebook nicht mehr gibt. */
  createDecision(notebookId: string, decision: NewDecision): string | null {
    const [a, b] =
      decision.kind === 'verworfen' ? decision.claimIds : [decision.preferredId, decision.otherId]
    return transaction(this.#db, () => {
      const sideA = this.#claimSide(notebookId, a)
      const sideB = this.#claimSide(notebookId, b)
      if (!sideA || !sideB) return null
      const id = randomUUID()
      this.#run(
        `INSERT INTO decision (id, notebook_id, kind, a_id, a_title, a_quoted,
           b_id, b_title, b_quoted, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        new Date().toISOString(),
      )
      this.#addKnown(id, decision.knownRelationIds)
      this.#bumpRevision(notebookId)
      return id
    })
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

  /** Inzwischen gelöschte Relationen fallen heraus. */
  #addKnown(decisionId: string, relationIds: readonly string[]): number {
    let added = 0
    for (const relationId of relationIds) {
      added += this.#run(
        `INSERT OR IGNORE INTO decision_known (decision_id, relation_id)
         SELECT ?, id FROM relation WHERE id = ?`,
        decisionId,
        relationId,
      )
    }
    return added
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
