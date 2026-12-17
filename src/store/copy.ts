import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

type Row = Record<string, unknown>

/**
 * Kopiert ein Notebook mit allem, was daran hängt, unter neuen IDs: Quellen, Fassungen, Texte,
 * Passagen samt Vektoren, Chats, Antworten, Aussagen, Relationen und Entscheidungen. Die Originale
 * teilen sich beide über den Hash. Läuft in der Transaktion des Aufrufers; den Stichwortindex
 * füllt der Store danach. Gibt die ID der Kopie zurück, null ohne Notebook.
 */
export function copyNotebookRows(
  db: DatabaseSync,
  notebookId: string,
  ownerId: string | null,
  name?: string,
): string | null {
  const all = (sql: string, ...params: SQLInputValue[]): Row[] =>
    db.prepare(sql).all(...params) as Row[]
  const notebook = all('SELECT * FROM notebook WHERE id = ?', notebookId)[0]
  if (!notebook) return null
  // Verweise innerhalb einer Tabelle (Vorschlag, Basislauf, Herkunft) zeigen auch nach vorn.
  db.exec('PRAGMA defer_foreign_keys = ON')

  const ids = new Map<string, string>()
  const fresh = (old: unknown): string => {
    const id = randomUUID()
    ids.set(old as string, id)
    return id
  }
  /** Pflichtverweis: Er muss im Notebook bleiben. */
  const ref = (old: unknown): string => {
    const id = ids.get(old as string)
    if (id === undefined) throw new Error(`Verweis aus dem Notebook heraus: ${String(old)}`)
    return id
  }
  /** Verweis in JSON: Was es nicht mehr gibt, bleibt als toter Verweis stehen wie im Original. */
  const keep = (old: string): string => ids.get(old) ?? old
  /** Freiwilliger Verweis: Was nicht mitkopiert wird, ist in der Kopie gelöscht. */
  const optional = (old: unknown): string | null =>
    old === null ? null : (ids.get(old as string) ?? null)

  /** `seq` vergibt SQLite neu; die Reihenfolge bleibt, weil die Zeilen sortiert kommen. */
  const insert = (table: string, rows: Row[], change: (row: Row) => Row): void => {
    let statement: ReturnType<DatabaseSync['prepare']> | undefined
    for (const row of rows) {
      const { seq: _seq, ...values } = { ...row, ...change(row) }
      const columns = Object.keys(values)
      statement ??= db.prepare(
        `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')})
         VALUES (${columns.map(() => '?').join(', ')})`,
      )
      statement.run(...(Object.values(values) as SQLInputValue[]))
    }
  }

  const copy = fresh(notebookId)
  insert('notebook', [notebook], () => ({
    id: copy,
    name: name ?? notebook.name,
    owner_id: ownerId,
  }))
  insert('chat', all('SELECT * FROM chat WHERE notebook_id = ? ORDER BY seq', notebookId), (r) => ({
    id: fresh(r.id),
    notebook_id: copy,
  }))

  const sources = all('SELECT * FROM source WHERE notebook_id = ? ORDER BY seq', notebookId)
  for (const r of sources) fresh(r.id)
  insert('source', sources, (r) => ({
    id: ref(r.id),
    notebook_id: copy,
    suggested_id: optional(r.suggested_id),
  }))
  const inSource = `IN (SELECT id FROM source WHERE notebook_id = ?)`
  insert(
    'source_version',
    all(`SELECT * FROM source_version WHERE source_id ${inSource} ORDER BY seq`, notebookId),
    (r) => ({ id: fresh(r.id), source_id: ref(r.source_id) }),
  )
  const inVersion = `IN (SELECT v.id FROM source_version v JOIN source s ON s.id = v.source_id
    WHERE s.notebook_id = ?)`
  insert(
    'import_run',
    all(`SELECT * FROM import_run WHERE version_id ${inVersion}`, notebookId),
    (r) => ({ version_id: ref(r.version_id) }),
  )
  insert(
    'document_text',
    all(`SELECT * FROM document_text WHERE version_id ${inVersion} ORDER BY rowid`, notebookId),
    (r) => ({ id: fresh(r.id), version_id: ref(r.version_id) }),
  )
  const inText = `IN (SELECT d.id FROM document_text d JOIN source_version v ON v.id = d.version_id
    JOIN source s ON s.id = v.source_id WHERE s.notebook_id = ?)`
  insert(
    'passage',
    all(`SELECT * FROM passage WHERE document_text_id ${inText} ORDER BY seq`, notebookId),
    (r) => ({ id: fresh(r.id), document_text_id: ref(r.document_text_id) }),
  )

  const inChat = `IN (SELECT id FROM chat WHERE notebook_id = ?)`
  insert(
    'message',
    all(`SELECT * FROM message WHERE chat_id ${inChat} ORDER BY seq`, notebookId),
    (r) => ({
      id: fresh(r.id),
      chat_id: ref(r.chat_id),
      versions: JSON.stringify((JSON.parse(r.versions as string) as string[]).map(keep)),
      found: JSON.stringify(
        (JSON.parse(r.found as string) as { documentTextId: string }[]).map((f) => ({
          ...f,
          documentTextId: keep(f.documentTextId),
        })),
      ),
    }),
  )
  const inMessage = `IN (SELECT m.id FROM message m JOIN chat c ON c.id = m.chat_id
    WHERE c.notebook_id = ?)`
  insert(
    'citation',
    all(`SELECT * FROM citation WHERE message_id ${inMessage} ORDER BY rowid`, notebookId),
    (r) => ({
      id: fresh(r.id),
      message_id: ref(r.message_id),
      document_text_id: optional(r.document_text_id),
    }),
  )

  const runs = all(
    `SELECT * FROM knowledge_run WHERE document_text_id ${inText} ORDER BY seq`,
    notebookId,
  )
  for (const r of runs) fresh(r.id)
  insert('knowledge_run', runs, (r) => ({
    id: ref(r.id),
    document_text_id: ref(r.document_text_id),
    basis_id: optional(r.basis_id),
  }))
  const inRun = `IN (SELECT k.id FROM knowledge_run k JOIN document_text d
    ON d.id = k.document_text_id JOIN source_version v ON v.id = d.version_id
    JOIN source s ON s.id = v.source_id WHERE s.notebook_id = ?)`
  insert(
    'knowledge_passage',
    all(`SELECT * FROM knowledge_passage WHERE run_id ${inRun} ORDER BY rowid`, notebookId),
    (r) => ({ run_id: ref(r.run_id) }),
  )
  const claims = all(`SELECT * FROM claim WHERE run_id ${inRun} ORDER BY seq`, notebookId)
  for (const r of claims) fresh(r.id)
  insert('claim', claims, (r) => ({
    id: ref(r.id),
    run_id: ref(r.run_id),
    carried_from: optional(r.carried_from),
  }))
  const inClaim = `IN (SELECT c.id FROM claim c WHERE c.run_id ${inRun})`
  insert(
    'claim_recheck',
    all(`SELECT * FROM claim_recheck WHERE run_id ${inRun} ORDER BY rowid`, notebookId),
    (r) => ({ run_id: ref(r.run_id), claim_id: ref(r.claim_id) }),
  )
  insert(
    'relation',
    all(`SELECT * FROM relation WHERE a_id ${inClaim} ORDER BY seq`, notebookId),
    (r) => ({
      id: fresh(r.id),
      run_id: optional(r.run_id),
      a_id: ref(r.a_id),
      b_id: ref(r.b_id),
    }),
  )
  const inRelation = `IN (SELECT id FROM relation WHERE a_id ${inClaim})`
  insert(
    'relation_evidence',
    all(`SELECT * FROM relation_evidence WHERE relation_id ${inRelation} ORDER BY seq`, notebookId),
    (r) => ({ relation_id: ref(r.relation_id), document_text_id: optional(r.document_text_id) }),
  )
  insert(
    'citation_claim',
    all(
      `SELECT * FROM citation_claim WHERE citation_id IN (SELECT id FROM citation
      WHERE message_id ${inMessage}) ORDER BY rowid`,
      notebookId,
    ),
    (r) => ({ citation_id: ref(r.citation_id), claim_id: ref(r.claim_id) }),
  )

  // Der Schnappschuss nennt Aussage und Quelle; eine gelöschte Seite hat dort leere IDs.
  const snapshot = (json: unknown): string | null => {
    if (json === null) return null
    const side = JSON.parse(json as string) as { id: string; sourceId: string }
    return JSON.stringify({
      ...side,
      id: keep(side.id),
      sourceId: keep(side.sourceId),
    })
  }
  insert(
    'decision',
    all('SELECT * FROM decision WHERE notebook_id = ? ORDER BY seq', notebookId),
    (r) => ({
      id: fresh(r.id),
      notebook_id: copy,
      a_id: optional(r.a_id),
      b_id: optional(r.b_id),
      a_snapshot: snapshot(r.a_snapshot),
      b_snapshot: snapshot(r.b_snapshot),
    }),
  )
  insert(
    'decision_known',
    all(
      `SELECT * FROM decision_known WHERE decision_id IN (SELECT id FROM decision
      WHERE notebook_id = ?) ORDER BY rowid`,
      notebookId,
    ),
    (r) => ({ decision_id: ref(r.decision_id), relation_id: ref(r.relation_id) }),
  )
  return copy
}
