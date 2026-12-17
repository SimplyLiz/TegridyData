import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { setup } from '../server/test-setup.ts'
import { Store, type User } from './store.ts'

const TEXT = `SELECT d.id FROM document_text d JOIN source_version v ON v.id = d.version_id
  JOIN source s ON s.id = v.source_id WHERE s.notebook_id = ?`
const RUN = `SELECT k.id FROM knowledge_run k WHERE k.document_text_id IN (${TEXT})`
const CLAIM = `SELECT id FROM claim WHERE run_id IN (${RUN})`
const MESSAGE = 'SELECT m.id FROM message m JOIN chat c ON c.id = m.chat_id WHERE c.notebook_id = ?'

/** Zeilen je Tabelle, die zu einem Notebook gehören. */
const TABLES: Record<string, string> = {
  chat: 'SELECT count(*) AS n FROM chat WHERE notebook_id = ?',
  source: 'SELECT count(*) AS n FROM source WHERE notebook_id = ?',
  source_version: `SELECT count(*) AS n FROM source_version
    WHERE source_id IN (SELECT id FROM source WHERE notebook_id = ?)`,
  document_text: `SELECT count(*) AS n FROM (${TEXT})`,
  import_run: `SELECT count(*) AS n FROM import_run WHERE version_id IN (SELECT v.id
    FROM source_version v JOIN source s ON s.id = v.source_id WHERE s.notebook_id = ?)`,
  passage: `SELECT count(*) AS n FROM passage WHERE embedding IS NOT NULL
    AND document_text_id IN (${TEXT})`,
  message: `SELECT count(*) AS n FROM (${MESSAGE})`,
  citation: `SELECT count(*) AS n FROM citation WHERE message_id IN (${MESSAGE})`,
  citation_claim: `SELECT count(*) AS n FROM citation_claim
    WHERE citation_id IN (SELECT id FROM citation WHERE message_id IN (${MESSAGE}))`,
  knowledge_run: `SELECT count(*) AS n FROM (${RUN})`,
  knowledge_passage: `SELECT count(*) AS n FROM knowledge_passage WHERE run_id IN (${RUN})`,
  claim: `SELECT count(*) AS n FROM (${CLAIM})`,
  claim_recheck: `SELECT count(*) AS n FROM claim_recheck WHERE run_id IN (${RUN})`,
  relation: `SELECT count(*) AS n FROM relation WHERE a_id IN (${CLAIM})`,
  relation_evidence: `SELECT count(*) AS n FROM relation_evidence
    WHERE relation_id IN (SELECT id FROM relation WHERE a_id IN (${CLAIM}))`,
  decision: 'SELECT count(*) AS n FROM decision WHERE notebook_id = ?',
  decision_known: `SELECT count(*) AS n FROM decision_known
    WHERE decision_id IN (SELECT id FROM decision WHERE notebook_id = ?)`,
}

function counts(db: DatabaseSync, notebookId: string): Record<string, number> {
  return Object.fromEntries(
    Object.entries(TABLES).map(([table, sql]) => {
      const params = Array(sql.split('?').length - 1).fill(notebookId)
      return [table, db.prepare(sql).get(...params)?.n as number]
    }),
  )
}

/** Die Demo in einem eigenen Ordner, mit „lisa“ als erstem Admin. */
function demo() {
  const dir = mkdtempSync(join(tmpdir(), 'ancs-kopie-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  cpSync(join(import.meta.dirname, '../../demo/datenbank/ancs.db'), join(dir, 'ancs.db'))
  const store = new Store(join(dir, 'ancs.db'))
  onTestFinished(() => store.close())
  const raw = new DatabaseSync(join(dir, 'ancs.db'))
  onTestFinished(() => raw.close())
  const lisa = store.createUser({ name: 'lisa', passwordHash: 'x', admin: true }) as User
  const [novara, ...rest] = store.notebooksOf(lisa.id)
  if (!novara || rest.length > 0) throw new Error('Die Demo hat genau ein Notebook')
  return { store, raw, lisa, novara }
}

it('kopiert die Demo vollständig: gleiche Inhalte, neue IDs, sofort durchsuchbar', () => {
  const { store, raw, lisa, novara } = demo()
  const relations = store.claims.stateInput(novara.id).relations
  const contradiction = relations.find((r) => r.kind === 'widerspricht')
  if (!contradiction) throw new Error('Die Demo hat Widersprüche')
  // Die Demo bringt eigene Entscheidungen mit; gezählt wird die hier angelegte dazu.
  const shipped = counts(raw, novara.id).decision ?? 0
  const decided = store.claims.createDecision(novara.id, {
    kind: 'vorrang',
    preferredId: contradiction.a,
    otherId: contradiction.b,
    reason: 'Neuer Bericht',
    knownRelationIds: [contradiction.id],
  })
  expect(decided).not.toBeNull()
  const before = counts(raw, novara.id)
  expect(before.passage).toBeGreaterThan(0)
  expect(before.claim).toBeGreaterThan(0)
  expect(before.decision).toBe(shipped + 1)

  const everlast = store.createUser({
    name: 'everlast',
    passwordHash: 'x',
    admin: false,
    copyOf: novara.id,
  }) as User
  const [copy, ...rest] = store.notebooksOf(everlast.id)
  expect(rest).toEqual([])
  if (!copy) throw new Error('Kopie fehlt')
  expect(copy.id).not.toBe(novara.id)
  expect(copy.name).toBe('Novara')
  expect(copy.revision).toBe(store.notebook(novara.id)?.revision)
  expect(store.isOwner(everlast.id, copy.id)).toBe(true)
  expect(store.isOwner(lisa.id, copy.id)).toBe(false)
  expect(store.notebooksOf(lisa.id).map((n) => n.id)).toEqual([novara.id])
  expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([])

  // Gleiche Zeilen, aber keine einzige geteilte ID.
  expect(counts(raw, copy.id)).toEqual(before)
  const strip = (view: typeof copy) =>
    view.sources.map((s) => ({
      title: s.title,
      versions: s.versions.map((v) => ({ ...v, id: '', documentTextId: '' })),
    }))
  expect(strip(copy)).toEqual(strip(novara))
  const ownIds = (id: string) => new Set(store.notebook(id)?.sources.flatMap((s) => [s.id]))
  const shared = [...ownIds(copy.id)].filter((id) => ownIds(novara.id).has(id))
  expect(shared).toEqual([])

  // Stichworte und Vektoren: gleiche Treffer an gleicher Stelle, ohne neu zu rechnen.
  const hits = (id: string) =>
    store
      .keywordHits(id, 'Unternehmenskunden Enterprise')
      .map((p) => {
        const row = raw
          .prepare('SELECT start, "end", hash, hex(embedding) AS vector FROM passage WHERE id = ?')
          .get(p)
        return JSON.stringify(row)
      })
      .sort()
  expect(hits(copy.id).length).toBeGreaterThan(0)
  expect(hits(copy.id)).toEqual(hits(novara.id))
  expect(store.keywordHits(copy.id, 'Unternehmenskunden')).not.toEqual(
    store.keywordHits(novara.id, 'Unternehmenskunden'),
  )

  // Chats, Antworten und Zitate zeigen auf die Kopie.
  const [chat] = store.chats(copy.id)
  const [original] = store.chats(novara.id)
  if (!chat || !original) throw new Error('Chat fehlt')
  expect(chat.name).toBe(original.name)
  const answers = store.answers(chat.id)
  expect(answers.map((a) => a.question)).toEqual(store.answers(original.id).map((a) => a.question))
  const texts = new Set(copy.sources.flatMap((s) => s.versions.map((v) => v.documentTextId)))
  const cited = answers.flatMap((a) => a.segments.flatMap((s) => s.citations))
  expect(cited.length).toBeGreaterThan(0)
  for (const c of cited) if (c.documentTextId) expect(texts.has(c.documentTextId)).toBe(true)

  // Aussagen und Entscheidung samt Schnappschuss.
  const claimIds = new Set(store.claims.claimsOfNotebook(copy.id).map((c) => c.id))
  expect(claimIds.size).toBe(store.claims.claimsOfNotebook(novara.id).length)
  const decision = store.claims.decisions(copy.id).find((d) => d.reason === 'Neuer Bericht')
  if (!decision) throw new Error('Entscheidung fehlt')
  const snapshot = raw
    .prepare('SELECT a_id, a_snapshot FROM decision WHERE notebook_id = ? AND reason = ?')
    .get(copy.id, 'Neuer Bericht') as { a_id: string; a_snapshot: string }
  expect(claimIds.has(snapshot.a_id)).toBe(true)
  const side = JSON.parse(snapshot.a_snapshot)
  expect(side.id).toBe(snapshot.a_id)
  expect(copy.sources.some((s) => s.id === side.sourceId)).toBe(true)
  expect(store.claims.stateInput(copy.id).relations.length).toBe(relations.length)

  // Widerruf im Original lässt die Entscheidung der Kopie stehen.
  expect(store.claims.revokeDecision(decided as string)).toBe(true)
  expect(store.claims.decisions(copy.id).every((d) => !d.revoked)).toBe(true)
})

it('Änderungen an Kopie oder Original bleiben dort', () => {
  const { store, raw, lisa, novara } = demo()
  const copy = store.copyNotebook(novara.id, lisa.id, 'Novara 2')
  if (!copy) throw new Error('Kopie fehlt')
  expect(copy.name).toBe('Novara 2')
  expect(store.notebooksOf(lisa.id)).toHaveLength(2)
  const before = counts(raw, novara.id)

  // Quelle in der Kopie löschen: Die Originale bleiben, das Original bleibt ganz.
  const source = copy.sources[0]
  if (!source) throw new Error('Quelle fehlt')
  const hashes = raw
    .prepare('SELECT DISTINCT hash FROM source_version WHERE source_id = ?')
    .all(source.id)
    .map((row) => row.hash)
  const removed = store.deleteSource(source.id)
  expect(removed?.unusedHashes).toEqual([])
  const [chat] = store.chats(copy.id)
  if (chat) store.deleteChat(chat)
  store.renameNotebook(copy.id, 'Umbenannt')
  expect(counts(raw, novara.id)).toEqual(before)
  expect(store.notebook(novara.id)?.name).toBe('Novara')
  expect(counts(raw, copy.id).message).toBe(0)

  // Das Original löschen: Die Kopie behält alles und ihre Originaldateien.
  const after = counts(raw, copy.id)
  const found = store.keywordHits(copy.id, 'Novara')
  expect(found.length).toBeGreaterThan(0)
  expect(store.deleteNotebook(novara.id)).toEqual(hashes)
  expect(counts(raw, copy.id)).toEqual(after)
  expect(store.keywordHits(copy.id, 'Novara')).toEqual(found)
  expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})

it('Server-Ablauf: lisa übernimmt die Demo, everlast und demo bekommen je eine Kopie', () => {
  const { store, raw, lisa, novara } = demo()
  for (const name of ['everlast', 'demo']) {
    store.createUser({ name, passwordHash: 'x', admin: false, copyOf: novara.id })
  }
  const owned = store.users().map((u) => store.notebooksOf(u.id).map((n) => n.name))
  expect(owned).toEqual([['Novara'], ['Novara'], ['Novara']])
  const ids = store.users().flatMap((u) => store.notebooksOf(u.id).map((n) => n.id))
  expect(new Set(ids).size).toBe(3)
  expect(store.notebooks().every((n) => store.ownerOf(n.id) !== null)).toBe(true)
  expect(store.notebooksOf(lisa.id)[0]?.id).toBe(novara.id)
  const reference = counts(raw, novara.id)
  for (const id of ids) expect(counts(raw, id)).toEqual(reference)
})

it('kopiert ein kleines Notebook mit offenem Vorschlag; Unbekanntes ändert nichts', async () => {
  const t = setup()
  const a = await t.importText('a.txt', 'Der Wartungsvertrag kostet 49 Euro.')
  const b = await t.importText('b.txt', 'Der Wartungsvertrag kostet 59 Euro.')
  const [first, second] = t.notebook().sources
  if (!first || !second) throw new Error('Quellen fehlen')
  // Vorschlag zeigt auf eine später kopierte Quelle der gleichen Tabelle.
  t.store.saveSuggestion(first.id, { sourceId: second.id, reason: 'name' })
  expect(a).not.toBe(b)

  const copy = t.store.copyNotebook(t.notebookId, t.user.id)
  if (!copy) throw new Error('Kopie fehlt')
  const [copyFirst, copySecond] = copy.sources
  expect(copyFirst?.suggestion).toEqual({ sourceId: copySecond?.id, title: 'b', reason: 'name' })
  expect(t.store.keywordHits(copy.id, 'Wartungsvertrag')).toHaveLength(2)
  expect(t.store.keywordHits(t.notebookId, 'Wartungsvertrag')).toHaveLength(2)

  const total = t.store.notebooks().length
  expect(t.store.copyNotebook('gibt-es-nicht', t.user.id)).toBeNull()
  expect(() =>
    t.store.createUser({ name: 'x', passwordHash: 'x', admin: false, copyOf: 'gibt-es-nicht' }),
  ).toThrow(/Kopie/)
  expect(t.store.userByName('x')).toBeNull()
  expect(t.store.notebooks()).toHaveLength(total)
})
