import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { ExtractedClaim } from '../claims/extract.ts'
import { computeStates } from '../claims/state.ts'
import { setup } from '../server/test-setup.ts'
import type { Evidence, KnowledgeRun, NewRelation, OpenPassage } from './claims.ts'
import { MIGRATIONS } from './schema.ts'
import { Store } from './store.ts'

const STAND = { model: 'modell-1', prompt: 'prompt-1' }
const USAGE = { inputTokens: 10, outputTokens: 2, durationMs: 5 }

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'everlast-wissen-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Aussage, deren Beleg die ganze Passage ist. */
const claimIn = (
  { start, end }: OpenPassage,
  over: Partial<ExtractedClaim> = {},
): ExtractedClaim => ({
  subject: 'Wartungsvertrag Basis',
  attribute: 'Preis',
  value: '49',
  unit: '€',
  basis: 'je Monat',
  negated: false,
  modality: 'gilt',
  scope: null,
  period: null,
  start,
  end,
  supported: 'ja',
  ...over,
})

function open(options: Parameters<typeof setup>[0] = {}) {
  const t = setup(options)
  const { claims } = t.store
  const textId = (versionId: string) => t.store.textOfVersion(versionId)?.id as string
  const start = (versionId: string, stand = STAND): KnowledgeRun => {
    const run = claims.startRun(textId(versionId), stand)
    if (!run) throw new Error('Kein Lauf')
    return run
  }
  const save = (runId: string, passage: OpenPassage, count = 1) =>
    claims.saveClaims(runId, passage, {
      claims: Array.from({ length: count }, () => claimIn(passage)),
      rejected: 0,
      usage: USAGE,
    })
  /** Erschließt die ganze Fassung, eine Aussage je Passage, und beginnt den Abgleich. */
  const extract = (versionId: string, stand = STAND) => {
    const run = start(versionId, stand)
    claims.beginStep(run.id, 'erschliessen')
    for (const passage of claims.openPassages(run.id)) save(run.id, passage)
    claims.beginStep(run.id, 'abgleichen')
    return run
  }
  /** Gleicht alle Aussagen ab; die Relationen gehören zur ersten. */
  const reconcile = (runId: string, relations: NewRelation[] = []) => {
    for (const [i, claim] of claims.claimsOfRun(runId).entries()) {
      const found = i === 0 ? relations : []
      claims.saveReconciliation(runId, claim.id, { relations: found, usage: USAGE })
    }
    return claims.finishRun(runId)
  }
  /** Importiert ein Dokument mit einer Passage und erschließt es. */
  const add = async (
    name: string,
    relations: (claimId: string, evidence: Evidence) => NewRelation[] = () => [],
  ) => {
    const versionId = await t.importText(`${name}.txt`, `Aussage aus ${name}.`)
    const run = extract(versionId)
    const claimId = claims.claimsOfRun(run.id)[0]?.id as string
    const evidence = { documentTextId: run.documentTextId, start: 0, end: 7 }
    reconcile(run.id, relations(claimId, evidence))
    const sourceId = t.store.version(versionId)?.sourceId as string
    return { versionId, sourceId, runId: run.id, claimId, evidence }
  }
  const states = () => computeStates(claims.stateInput(t.notebookId))
  const stateOf = (claimId: string) => states().claims.get(claimId)?.state
  const revision = () => t.notebook().revision
  /** Ob `work` die Revision erhöht. */
  const bumps = (work: () => unknown) => {
    const before = revision()
    work()
    return revision() > before
  }
  return { ...t, claims, textId, start, save, extract, reconcile, add, states, stateOf, bumps }
}

const contradicts = (a: string, b: string): NewRelation => ({
  kind: 'widerspricht',
  a,
  b,
  question: null,
  evidence: [],
})
const supersedes = (a: string, b: string, ...evidence: Evidence[]): NewRelation => ({
  kind: 'löst ab',
  extent: 'ganz',
  a,
  b,
  question: null,
  evidence,
})

const long = (word: string) => `${word} `.repeat(120).trim()
const THREE = ['eins', 'zwei', 'drei'].map(long).join('\n\n')

it('gibt Entscheidungen aus der Zeit ohne Schnappschuss nachträglich einen', () => {
  const path = join(tempDir(), 'db')
  const before = MIGRATIONS.findIndex((sql) => sql.includes('a_snapshot'))
  const raw = new DatabaseSync(path)
  for (const sql of MIGRATIONS.slice(0, before)) raw.exec(sql)
  raw.exec(`PRAGMA user_version = ${before};
    INSERT INTO notebook (id, name) VALUES ('n', 'Alt');
    INSERT INTO source (id, notebook_id, title) VALUES ('s', 'n', 'Vertrag');
    INSERT INTO source_version (id, source_id, hash, file_name, kind, created_at)
      VALUES ('v', 's', 'h', 'a.txt', 'txt', '2026');
    INSERT INTO document_text (id, version_id, parser, text, boxes, pages, pages_without_text)
      VALUES ('d', 'v', 'p', 'Preis 49', '[]', '[]', '[]');
    INSERT INTO knowledge_run (id, document_text_id, model, prompt) VALUES ('r', 'd', 'm', 'p');
    INSERT INTO knowledge_passage VALUES ('r', 0, 8, 'h', 0);
    INSERT INTO claim (id, run_id, passage_start, subject, attribute, value, negated, modality,
      start, "end", supported) VALUES ('c', 'r', 0, 'Wartung', 'Preis', '49', 0, 'gilt', 0, 8, 'ja');
    INSERT INTO decision (id, notebook_id, kind, a_id, a_title, a_quoted, b_title, b_quoted,
      created_at) VALUES ('x', 'n', 'vorrang', 'c', 'Vertrag', 'Preis 49', 'Weg', 'Preis 51', '1');`)
  raw.close()
  const store = new Store(path)
  expect(store.claims.decisions('n')[0]?.sides).toMatchObject([
    { id: 'c', subject: 'Wartung', value: '49', unit: null, title: 'Vertrag', sourceId: 's' },
    { id: '', subject: '', title: 'Weg', quoted: 'Preis 51' },
  ])
  store.close()
})

it('migriert eine gefüllte alte Datenbank, ohne Vorhandenes zu ändern', () => {
  const path = join(tempDir(), 'db')
  const before = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE knowledge_run'))
  const raw = new DatabaseSync(path)
  for (const sql of MIGRATIONS.slice(0, before)) raw.exec(sql)
  raw.exec(`PRAGMA user_version = ${before};
    INSERT INTO notebook (id, name, revision) VALUES ('n', 'Alt', 7);
    INSERT INTO source (id, notebook_id, title) VALUES ('s', 'n', 'Vertrag');
    INSERT INTO source_version (id, source_id, hash, file_name, kind, selected, created_at)
      VALUES ('v', 's', 'h', 'a.txt', 'txt', 1, '2026');
    INSERT INTO document_text (id, version_id, parser, text, boxes, pages, pages_without_text)
      VALUES ('d', 'v', 'p', 'Der Preis beträgt 49 €.', '[]', '[]', '[]');
    INSERT INTO import_run (version_id, step, status, published)
      VALUES ('v', 'indexieren', 'durchsuchbar', 1);
    INSERT INTO passage (id, document_text_id, start, "end", headings, hash)
      VALUES ('d#000000', 'd', 0, 23, '[]', 'ph');
    INSERT INTO chat (id, notebook_id, name) VALUES ('c', 'n', 'Preis?');
    INSERT INTO message (id, chat_id, question, search_status, status, model, revision, versions,
      created_at) VALUES ('m', 'c', 'Preis?', 'ok', 'fertig', 'x', 7, '["v"]', '2026');
    INSERT INTO citation (id, message_id, segment, position, document_text_id, title, start, "end",
      quoted, kind) VALUES ('z', 'm', 0, 0, 'd', 'Vertrag', 0, 9, 'Der Preis', 'txt');`)
  const tables = raw
    .prepare(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'passage_words%'`,
    )
    .all()
    .map((row) => {
      const columns = raw.prepare(`SELECT name FROM pragma_table_info(?)`).all(row.name as string)
      return { name: row.name, columns: columns.map((c) => `"${c.name}"`).join(', ') }
    })
  // Nur die Spalten von vorher: Neue dürfen dazukommen.
  const dump = (db: DatabaseSync) =>
    tables.map(({ name, columns }) => [name, db.prepare(`SELECT ${columns} FROM "${name}"`).all()])
  const old = dump(raw)
  raw.close()

  const store = new Store(path)
  const after = new DatabaseSync(path)
  expect(dump(after)).toEqual(old)
  after.close()
  const run = store.claims.startRun('d', STAND)
  expect(run).toMatchObject({ status: 'wartet', versionId: 'v', notebookId: 'n', total: 1 })
  store.claims.beginStep(run?.id as string, 'erschliessen')
  const [passage] = store.claims.openPassages(run?.id as string)
  expect(passage?.text).toBe('Der Preis beträgt 49 €.')
  store.claims.saveClaims(run?.id as string, passage as OpenPassage, {
    claims: [claimIn(passage as OpenPassage)],
    rejected: 0,
    usage: USAGE,
  })
  expect(store.claims.claimsOfNotebook('n')).toHaveLength(1)
  store.close()
})

describe('Lauf', () => {
  it('setzt nach einem Absturz fort, auch hinter Passagen ohne Aussagen', async () => {
    const path = join(tempDir(), 'db')
    const t = open({ dbPath: path })
    const versionId = await t.importText('a.txt', THREE)
    const run = t.start(versionId)
    t.claims.beginStep(run.id, 'erschliessen')
    const [first, second, third] = t.claims.openPassages(run.id) as [
      OpenPassage,
      OpenPassage,
      OpenPassage,
    ]
    expect(t.claims.saveClaims(run.id, first, { claims: [], rejected: 2, usage: USAGE })).toBe(true)
    t.save(run.id, second, 2)
    t.store.close()

    const again = new Store(path)
    onTestFinished(() => again.close())
    again.claims.requeueRuns()
    const next = again.claims.nextRun()
    expect(next).toMatchObject({
      id: run.id,
      step: 'erschliessen',
      status: 'wartet',
      done: 2,
      total: 3,
      inputTokens: 20,
      outputTokens: 4,
      durationMs: 10,
    })
    expect(again.claims.startRun(run.documentTextId, STAND)?.id).toBe(run.id)
    again.claims.beginStep(run.id, 'erschliessen')
    expect(again.claims.openPassages(run.id)).toEqual([third])
    expect(() => again.claims.beginStep(run.id, 'abgleichen')).toThrow(/erschlossen/)
    again.claims.saveClaims(run.id, third, { claims: [], rejected: 0, usage: USAGE })

    again.claims.beginStep(run.id, 'abgleichen')
    const [a, b] = again.claims.claimsOfRun(run.id)
    again.claims.saveReconciliation(run.id, a?.id as string, { relations: [], usage: USAGE })
    again.claims.requeueRuns()
    expect(again.claims.nextRun()).toMatchObject({
      step: 'abgleichen',
      done: 1,
      total: 2,
    })
    again.claims.beginStep(run.id, 'abgleichen')
    expect(() => again.claims.finishRun(run.id)).toThrow(/vollständig/)
    const open2 = again.claims.claimsOfRun(run.id).filter((c) => !c.reconciled)
    expect(open2.map((c) => c.id)).toEqual([b?.id])
    again.claims.saveReconciliation(run.id, b?.id as string, { relations: [], usage: USAGE })
    expect(again.claims.finishRun(run.id)).toBe(true)
    expect(again.claims.run(run.id)?.status).toBe('fertig')
    expect(again.claims.nextRun()).toBeNull()
  })

  it('speichert eine Passage ganz oder gar nicht', async () => {
    const t = open()
    const run = t.start(await t.importText('a.txt', THREE))
    t.claims.beginStep(run.id, 'erschliessen')
    const passage = t.claims.openPassages(run.id)[0] as OpenPassage
    const outside = claimIn(passage, { end: passage.end + 1 })
    expect(() =>
      t.claims.saveClaims(run.id, passage, {
        claims: [claimIn(passage), outside],
        rejected: 0,
        usage: USAGE,
      }),
    ).toThrow(/außerhalb/)
    expect(t.claims.openPassages(run.id)).toHaveLength(3)
    expect(t.claims.claimsOfRun(run.id)).toEqual([])
    expect(t.claims.run(run.id)).toMatchObject({ done: 0, inputTokens: 0 })
    t.save(run.id, passage)
    expect(() => t.save(run.id, passage)).toThrow()
  })

  it('gibt alle Felder einer Aussage unverändert zurück', async () => {
    const t = open()
    const run = t.start(await t.importText('a.txt', 'Text'))
    t.claims.beginStep(run.id, 'erschliessen')
    const passage = t.claims.openPassages(run.id)[0] as OpenPassage
    const fields = claimIn(passage, {
      unit: null,
      basis: null,
      negated: true,
      modality: 'abgelehnt',
      scope: 'Österreich',
      period: 'ab 2027',
      supported: 'ungeprüft',
    })
    t.claims.saveClaims(run.id, passage, { claims: [fields], rejected: 0, usage: USAGE })
    expect(t.claims.claimsOfRun(run.id)[0]).toMatchObject({ ...fields, reconciled: false })
  })

  it('bleibt nach einem Fehler gescheitert, bis er wiederholt wird; das Dokument bleibt durchsuchbar', async () => {
    const t = open()
    const versionId = await t.importText('a.txt', THREE)
    const run = t.start(versionId)
    t.claims.beginStep(run.id, 'erschliessen')
    const passage = t.claims.openPassages(run.id)[0] as OpenPassage
    t.save(run.id, passage)
    expect(t.claims.failRun(run.id, 'Modell nicht erreichbar', true)).toBe(true)
    expect(t.start(versionId)).toMatchObject({
      id: run.id,
      status: 'fehler',
      error: 'Modell nicht erreichbar',
      retryable: true,
    })
    expect(t.store.version(versionId)?.status).toBe('durchsuchbar')
    expect(t.claims.beginStep(run.id, 'erschliessen')).toBe(false)
    expect(t.claims.retryRun(run.id)).toBe(true)
    expect(t.claims.retryRun(run.id)).toBe(false)
    expect(t.claims.run(run.id)).toMatchObject({ status: 'wartet', error: null, retryable: false })
    expect(t.claims.openPassages(run.id)).toHaveLength(2)
  })

  it('anderer Stand: neuer Lauf, und der alte fertige gilt bis zu dessen Abschluss', async () => {
    const t = open()
    const { versionId, runId, claimId } = await t.add('a')
    expect(t.start(versionId)).toMatchObject({ id: runId, status: 'fertig' })

    let next: KnowledgeRun | undefined
    expect(
      t.bumps(() => {
        next = t.extract(versionId, { ...STAND, prompt: 'prompt-2' })
      }),
    ).toBe(false)
    const id = next?.id as string
    expect(t.claims.claimsOfNotebook(t.notebookId).map((c) => c.id)).toEqual([claimId])
    expect(t.bumps(() => t.reconcile(id))).toBe(true)
    expect(t.claims.claimsOfNotebook(t.notebookId).map((c) => c.runId)).toEqual([id])
  })

  it('ein ersetzter unfertiger Lauf nimmt nichts mehr an und lässt sich nicht wiederholen', async () => {
    const t = open()
    const versionId = await t.importText('a.txt', THREE)
    const run = t.start(versionId)
    t.claims.beginStep(run.id, 'erschliessen')
    const [first, second] = t.claims.openPassages(run.id) as [OpenPassage, OpenPassage]
    t.save(run.id, first)
    expect(t.bumps(() => t.start(versionId, { ...STAND, model: 'modell-2' }))).toBe(true)
    expect(t.save(run.id, second)).toBe(false)
    expect(t.claims.finishRun(run.id)).toBe(false)
    expect(t.claims.retryRun(run.id)).toBe(false)
    expect(t.claims.run(run.id)).toMatchObject({ status: 'fehler', retryable: false })
    expect(t.claims.claimsOfNotebook(t.notebookId)).toEqual([])
  })
})

describe('erneutes Zerlegen', () => {
  it('mit gleichem Ergebnis ändert nichts, auch nicht an Entscheidungen', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b', (id) => [contradicts(id, a.claimId)])
    t.claims.createDecision(t.notebookId, {
      kind: 'vorrang',
      preferredId: a.claimId,
      otherId: b.claimId,
      reason: null,
      knownRelationIds: [],
    })
    const before = t.claims.stateInput(t.notebookId)
    // Der Import zerlegt genauso wie vorher, die Zeilen sind aber neu.
    t.store.beginImportStep(a.versionId, 'zerlegen')
    t.store.failImport(a.versionId, 'Test', true)
    t.store.retryImport(a.versionId)
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(t.claims.stateInput(t.notebookId)).toEqual(before)
    expect(t.start(a.versionId).id).toBe(a.runId)

    // Andere Zerlegung: Das alte Wissen gilt weiter, bis ein neuer Lauf fertig ist.
    t.store.replacePassages(a.versionId, t.textId(a.versionId), [
      { start: 0, end: 7, page: null, headings: [], hash: 'neu' },
    ])
    expect(t.claims.stateInput(t.notebookId)).toEqual(before)
    const next = t.start(a.versionId)
    expect(next.id).not.toBe(a.runId)
    expect(t.claims.openPassages(next.id).map((p) => p.text)).toEqual(['Aussage'])
    t.extract(a.versionId)
    t.reconcile(next.id)
    expect(t.states().reviews.size).toBe(1)
    expect(t.stateOf(b.claimId)).toBe('kein Widerspruch bekannt')
  })

  it('mitten im Lauf mit anderem Ergebnis: der Lauf hört auf, startRun beginnt neu', async () => {
    const t = open()
    const versionId = await t.importText('a.txt', THREE)
    const run = t.start(versionId)
    t.claims.beginStep(run.id, 'erschliessen')
    const [first, second] = t.claims.openPassages(run.id) as [OpenPassage, OpenPassage]
    t.save(run.id, first)
    t.store.replacePassages(versionId, t.textId(versionId), [
      { start: 0, end: second.end, page: null, headings: [], hash: 'neu' },
    ])
    expect(t.save(run.id, second)).toBe(false)
    expect(t.claims.beginStep(run.id, 'erschliessen')).toBe(false)
    const next = t.start(versionId)
    expect(next).toMatchObject({ status: 'wartet', done: 0, total: 1 })
    expect(next.id).not.toBe(run.id)
  })
})

describe('Löschen', () => {
  it('Belegquelle gelöscht: die Ablösung gilt nicht mehr, der Konflikt ist wieder offen', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b')
    const c = await t.add('c', (_, evidence) => [supersedes(b.claimId, a.claimId, evidence)])
    expect(t.stateOf(a.claimId)).toBe('überholt')
    expect(t.bumps(() => t.store.deleteSource(c.sourceId))).toBe(true)
    expect(t.claims.run(c.runId)).toBeNull()
    expect(t.stateOf(a.claimId)).toBe('umstritten')
    expect(t.stateOf(b.claimId)).toBe('umstritten')
  })

  it('eine von zwei Belegquellen gelöscht: der Rest genügt nicht', async () => {
    const t = open()
    const a = await t.add('a')
    const c = await t.add('c')
    await t.add('b', (id, own) => [supersedes(id, a.claimId, own, c.evidence)])
    expect(t.stateOf(a.claimId)).toBe('überholt')
    t.store.deleteSource(c.sourceId)
    expect(t.stateOf(a.claimId)).toBe('umstritten')
  })

  it('eine Seite gelöscht: Relation weg, Entscheidung bleibt lesbar und wird gemeldet', async () => {
    const path = join(tempDir(), 'db')
    const t = open({ dbPath: path })
    const a = await t.add('a')
    const b = await t.add('b', (id) => [contradicts(id, a.claimId)])
    const id = t.claims.createDecision(t.notebookId, {
      kind: 'vorrang',
      preferredId: b.claimId,
      otherId: a.claimId,
      reason: 'neuer',
      knownRelationIds: [],
    }) as string
    t.store.deleteSource(b.sourceId)
    expect(t.claims.stateInput(t.notebookId).relations).toEqual([])
    expect(t.stateOf(a.claimId)).toBe('kein Widerspruch bekannt')
    expect(t.states().reviews.get(id)).toEqual({ relationIds: [], decisionIds: [] })
    const raw = new DatabaseSync(path)
    onTestFinished(() => raw.close())
    expect(raw.prepare('SELECT a_id, a_title, a_quoted, reason FROM decision').get()).toEqual({
      a_id: null,
      a_title: 'b',
      a_quoted: 'Aussage aus b.',
      reason: 'neuer',
    })

    t.store.deleteSource(a.sourceId)
    for (const table of ['knowledge_run', 'knowledge_passage', 'claim', 'relation']) {
      expect(raw.prepare(`SELECT * FROM ${table}`).all()).toEqual([])
    }
    // Auch ganz ohne Aussagen bleibt der Wortlaut lesbar.
    expect(t.claims.decisions(t.notebookId)).toMatchObject([
      { id, revoked: false, sides: [{ id: b.claimId }, { quoted: 'Aussage aus a.' }] },
    ])
    expect(t.states().reviews.get(id)).toEqual({ relationIds: [], decisionIds: [] })
  })

  it('während des Laufs: Schreibzugriffe geben false zurück', async () => {
    const t = open()
    const versionId = await t.importText('a.txt', THREE)
    const run = t.start(versionId)
    t.claims.beginStep(run.id, 'erschliessen')
    const passage = t.claims.openPassages(run.id)[0] as OpenPassage
    t.store.deleteSource(t.store.version(versionId)?.sourceId as string)
    expect(t.save(run.id, passage)).toBe(false)
    expect(t.claims.beginStep(run.id, 'erschliessen')).toBe(false)
    expect(t.claims.failRun(run.id, 'x', true)).toBe(false)
    expect(t.claims.finishRun(run.id)).toBe(false)
    expect(t.claims.startRun(run.documentTextId, STAND)).toBeNull()
  })

  it('Gegenseite oder Beleg während des Abgleichs gelöscht: kein falscher Beleg', async () => {
    const t = open()
    const a = await t.add('a')
    const gone = await t.add('weg')
    const run = t.extract(await t.importText('b.txt', 'Aussage aus b.'))
    const own = t.claims.claimsOfRun(run.id)[0]?.id as string
    t.store.deleteSource(gone.sourceId)
    t.reconcile(run.id, [contradicts(own, gone.claimId), supersedes(own, a.claimId, gone.evidence)])
    expect(t.claims.stateInput(t.notebookId).relations).toHaveLength(1)
    expect(t.stateOf(a.claimId)).toBe('umstritten')
  })

  it('ein ganzes Notebook', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b', (id, own) => [supersedes(id, a.claimId, own)])
    t.claims.createDecision(t.notebookId, {
      kind: 'verworfen',
      claimIds: [a.claimId, b.claimId],
      reason: null,
      knownRelationIds: [],
    })
    t.store.createNotebook('Zwei')
    expect(t.store.deleteNotebook(t.notebookId)).toHaveLength(2)
    expect(t.claims.stateInput(t.notebookId)).toMatchObject({ claims: [], decisions: [] })
  })
})

describe('Abgleich', () => {
  it('verlangt für „löst ab“ und „vereinbar“ eine Belegstelle im Text', async () => {
    const t = open()
    const a = await t.add('a')
    const run = t.extract(await t.importText('b.txt', 'Aussage aus b.'))
    const own = t.claims.claimsOfRun(run.id)[0]?.id as string
    const save = (relation: NewRelation) => () =>
      t.claims.saveReconciliation(run.id, own, { relations: [relation], usage: USAGE })
    expect(save(supersedes(own, a.claimId))).toThrow(/Belegstelle/)
    expect(save({ ...contradicts(own, a.claimId), kind: 'vereinbar' })).toThrow(/Belegstelle/)
    expect(save(supersedes(own, a.claimId, { ...a.evidence, end: 999 }))).toThrow(/außerhalb/)
    expect(t.claims.claimsOfRun(run.id)[0]?.reconciled).toBe(false)
  })

  it('übernimmt das Ergebnis der Gegenprüfung', async () => {
    const t = open()
    const a = await t.add('a')
    const run = t.extract(await t.importText('b.txt', 'Aussage aus b.'))
    const own = t.claims.claimsOfRun(run.id)[0]?.id as string
    expect(t.stateOf(own)).toBe('noch nicht abgeglichen')
    t.claims.saveReconciliation(run.id, own, {
      relations: [contradicts(own, a.claimId)],
      supported: [{ claimId: own, supported: 'nein' }],
      usage: USAGE,
    })
    expect(t.stateOf(a.claimId)).toBe('kein Widerspruch bekannt')
    expect(t.stateOf(own)).toBe('umstritten')
  })
})

describe('Entscheidungen', () => {
  it('„bitte prüfen“ nur für Neues, Bestätigung hakt ab, Widerruf öffnet wieder', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b', (id) => [contradicts(id, a.claimId)])
    const c = await t.add('c', (id) => [contradicts(id, a.claimId)])
    const shown = t.claims.stateInput(t.notebookId).relations.map((r) => r.id)
    const id = t.claims.createDecision(t.notebookId, {
      kind: 'vorrang',
      preferredId: a.claimId,
      otherId: b.claimId,
      reason: null,
      knownRelationIds: [...shown, 'inzwischen gelöscht'],
    }) as string
    expect(t.stateOf(b.claimId)).toBe('überholt')
    expect(t.states().reviews.size).toBe(0)

    await t.add('d', (own) => [contradicts(own, a.claimId)])
    const news = t.states().reviews.get(id)?.relationIds as string[]
    expect(news).toHaveLength(1)
    expect(shown).not.toContain(news[0])
    expect(t.bumps(() => t.claims.confirmDecision(id, news))).toBe(true)
    expect(t.states().reviews.size).toBe(0)
    expect(t.bumps(() => t.claims.confirmDecision(id, news))).toBe(false)
    expect(t.stateOf(c.claimId)).toBe('umstritten')

    expect(t.bumps(() => t.claims.revokeDecision(id))).toBe(true)
    expect(t.claims.revokeDecision(id)).toBe(false)
    expect(t.claims.confirmDecision(id, [])).toBe(false)
    expect(t.stateOf(b.claimId)).toBe('umstritten')
  })

  it('gegensätzliche Entscheidungen bleiben gemeldet', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b', (id) => [contradicts(id, a.claimId)])
    const knownRelationIds = t.claims.stateInput(t.notebookId).relations.map((r) => r.id)
    const base = { kind: 'vorrang', reason: null, knownRelationIds } as const
    const decide = (preferredId: string, otherId: string) =>
      t.claims.createDecision(t.notebookId, { ...base, preferredId, otherId }) as string
    const ids = [decide(a.claimId, b.claimId), decide(b.claimId, a.claimId)]
    for (const id of ids) t.claims.confirmDecision(id, knownRelationIds)
    expect([...t.states().reviews.keys()].sort()).toEqual([...ids].sort())
  })

  it('nur zu Aussagen des Notebooks', async () => {
    const t = open()
    const a = await t.add('a')
    const b = await t.add('b')
    const other = t.store.createNotebook('Zwei').id
    const decision = {
      kind: 'verworfen',
      claimIds: [a.claimId, b.claimId],
      reason: null,
      knownRelationIds: [],
    } as const
    expect(t.claims.createDecision(other, decision)).toBeNull()
    expect(t.claims.createDecision(t.notebookId, decision)).not.toBeNull()
  })
})

it('Revision: Aussagen erhöhen sie, eine leere Passage und ein Fehler nicht', async () => {
  const t = open()
  const run = t.start(await t.importText('a.txt', THREE))
  t.claims.beginStep(run.id, 'erschliessen')
  const [first, second] = t.claims.openPassages(run.id) as [OpenPassage, OpenPassage]
  expect(t.bumps(() => t.save(run.id, first, 0))).toBe(false)
  expect(t.bumps(() => t.save(run.id, second))).toBe(true)
  expect(t.bumps(() => t.claims.failRun(run.id, 'x', true))).toBe(false)
})
