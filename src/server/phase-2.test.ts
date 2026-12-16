import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { MIGRATIONS } from '../store/schema.ts'
import { Store } from '../store/store.ts'
import { fakeEmbedder, setup } from './test-setup.ts'

const ALT = 'Der Standardpreis beträgt 54 Euro je Monat. Er gilt für alle Verträge ab Januar.'
const NEU = 'Der Standardpreis beträgt 62 Euro je Monat. Er gilt für alle Verträge ab Januar.'

function sources(t: ReturnType<typeof setup>) {
  return t.notebook().sources
}

it('schlägt eine neue Fassung vor und übernimmt sie in die ältere Quelle', async () => {
  const t = setup()
  const old = await t.importText('Preise.txt', ALT)
  const next = await t.importText('Preise v2.txt', NEU)
  const [first, second] = sources(t)
  expect(first?.suggestion).toBeNull()
  expect(second?.suggestion).toEqual({
    sourceId: first?.id,
    title: 'Preise',
    reason: expect.any(String),
  })
  // Bis zur Entscheidung sind beide ganz normale Quellen.
  expect([t.versionView(old).selected, t.versionView(next).selected]).toEqual([true, true])

  const { revision } = t.notebook()
  expect(t.store.resolveSuggestion(second?.id as string, true).ok).toBe(true)
  expect(sources(t)).toHaveLength(1)
  expect(sources(t)[0]).toMatchObject({ id: first?.id, title: 'Preise', suggestion: null })
  expect(sources(t)[0]?.versions.map((v) => [v.id, v.selected])).toEqual([
    [next, true],
    [old, false],
  ])
  expect(t.notebook().revision).toBe(revision + 1)
})

it('wählt beim Annehmen die angenommene Fassung, auch wenn die ältere Quelle eine spätere hat', async () => {
  const t = setup()
  const old = await t.importText('Preise.txt', ALT)
  const accepted = await t.importText('Preise v2.txt', NEU)
  const [first, second] = sources(t)
  const later = await t.importText('Anderes.txt', 'Etwas ganz anderes.', first?.id)
  t.store.resolveSuggestion(second?.id as string, true)
  expect([old, accepted, later].map((id) => t.versionView(id).selected)).toEqual([
    false,
    true,
    false,
  ])
})

it('findet eine übernommene Fassung unter dem Titel der älteren Quelle', async () => {
  const t = setup()
  await t.importText('Tarifblatt.txt', ALT)
  const next = await t.importText('Konditionen.txt', NEU)
  const { id } = t.notebook()
  expect(t.store.keywordHits(id, 'Konditionen')).toHaveLength(1)
  t.store.resolveSuggestion(sources(t)[1]?.id as string, true)
  expect(t.store.keywordHits(id, 'Konditionen')).toEqual([])
  expect(t.store.keywordHits(id, 'Tarifblatt')).toEqual([
    expect.stringContaining(t.store.textOfVersion(next)?.id as string),
  ])
  // Anzeige und Prompt nennen dagegen die eigene Datei.
  const text = t.store.textOfVersion(next)?.id as string
  expect(t.store.documentText(text)?.title).toBe('Konditionen')
  expect(t.store.snapshot(id, 'm').passages.map((p) => p.title)).toEqual(['Konditionen'])
  expect(t.store.claims.documents(id).map((d) => d.title)).toEqual(['Tarifblatt', 'Konditionen'])
})

it('vergisst einen abgelehnten Vorschlag und lässt beide Quellen bestehen', async () => {
  const t = setup()
  await t.importText('Preise.txt', ALT)
  await t.importText('Preise v2.txt', NEU)
  const id = sources(t)[1]?.id as string
  expect(t.store.resolveSuggestion(id, false).ok).toBe(true)
  expect(sources(t).map((s) => s.suggestion)).toEqual([null, null])
  expect(t.store.resolveSuggestion(id, true)).toEqual({ ok: false, reason: 'kein_vorschlag' })
  expect(t.store.resolveSuggestion('fehlt', true)).toEqual({ ok: false, reason: 'quelle_fehlt' })
})

it('lenkt Vorschläge um, wenn ihr Ziel übernommen wird, und löscht sie mit dem Ziel', async () => {
  const t = setup()
  await t.importText('Preise.txt', ALT)
  await t.importText('Preise v2.txt', NEU)
  await t.importText('Preise v3.txt', NEU.replace('ab Januar', 'ab Februar'))
  const [a, b, c] = sources(t)
  expect(c?.suggestion?.sourceId).toBe(b?.id)
  t.store.resolveSuggestion(b?.id as string, true)
  expect(sources(t)[1]?.suggestion?.sourceId).toBe(a?.id)
  t.store.deleteSource(a?.id as string)
  expect(sources(t).map((s) => [s.id, s.suggestion])).toEqual([[c?.id, null]])
})

it('schlägt nichts vor, wenn der Nutzer die Quelle selbst gewählt hat', async () => {
  const t = setup()
  await t.importText('Preise.txt', ALT)
  await t.importText('Urlaub.txt', 'Der Jahresurlaub beträgt dreißig Tage für alle.')
  await t.importText('Preise v2.txt', NEU, sources(t)[1]?.id)
  expect(sources(t).map((s) => s.suggestion)).toEqual([null, null])
})

it('löscht ein Notebook samt Originalen, aber nie das letzte und nichts Geteiltes', async () => {
  const t = setup()
  const own = t.store.version(await t.importText('eigen.txt', 'nur hier'))
  const shared = t.store.version(await t.importText('geteilt.txt', 'in beiden'))
  if (!own || !shared) throw new Error()
  expect(t.store.deleteNotebook(t.notebookId)).toBeNull()

  const other = t.store.createNotebook('Zweites', t.user.id)
  t.store.registerVersion({ ...shared, notebookId: other.id, sourceId: null })
  expect(t.store.deleteNotebook(t.notebookId)).toEqual([own.hash])
  expect(t.store.notebooks().map((n) => n.name)).toEqual(['Zweites'])
  expect(existsSync(join(t.dir, 'originals'))).toBe(true)
})

it('übersteht, dass das Notebook während einer Frage gelöscht wird', async () => {
  let hold = false
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  const embedder = fakeEmbedder({
    before: () => {
      if (!hold) return
      reached.resolve()
      return gate.promise
    },
  })
  const t = setup({ embedder })
  await t.importText('a.txt', ALT)
  t.store.createNotebook('Zweites', t.user.id)
  hold = true
  const asked = t.answers.ask(t.chat, 'Preis?', new AbortController().signal, async () => {})
  await reached.promise
  t.store.deleteNotebook(t.notebookId)
  gate.resolve()
  await asked.catch(() => {})
  expect(t.store.notebooks()).toHaveLength(1)
  await t.answers.stop()
})

it('hebt eine Datenbank aus Phase 1 an, ohne Fassungen, Texte oder Zitate zu verlieren', () => {
  const t = setup()
  const path = join(t.dir, 'alt.db')
  const raw = new DatabaseSync(path)
  raw.exec(MIGRATIONS[0] as string)
  raw.exec(`PRAGMA user_version = 1;
    INSERT INTO notebook (id, name) VALUES ('n', 'Alt');
    INSERT INTO source (id, notebook_id, title) VALUES ('s', 'n', 'Preise');
    INSERT INTO source_version (id, source_id, hash, file_name, kind, selected, created_at)
      VALUES ('v', 's', 'h', 'Preise.txt', 'txt', 1, '2026-12-15');
    INSERT INTO import_run (version_id, step, status, published)
      VALUES ('v', 'indexieren', 'durchsuchbar', 1);
    INSERT INTO document_text VALUES ('d', 'v', 'txt-1', 'Grüße', '[]', '[]', '[]');
    INSERT INTO passage (id, document_text_id, start, "end", headings, hash)
      VALUES ('d#000000', 'd', 0, 5, '[]', 'x');
    INSERT INTO message (id, notebook_id, question, segments, search_status, status, model,
      revision, versions, created_at)
      VALUES ('m', 'n', 'Frage', '[]', 'ok', 'fertig', 'x', 0, '["v"]', '2026-12-15');
    INSERT INTO citation VALUES ('c', 'm', 0, 0, 'd', 'Preise', 0, 5, 'Grüße', NULL);`)
  raw.close()

  const store = new Store(path)
  expect(store.notebook('n')?.sources[0]?.versions[0]).toMatchObject({
    id: 'v',
    selected: true,
    documentTextId: 'd',
  })
  expect(store.snapshot('n', 'x').passages).toHaveLength(1)
  expect(store.keywordHits('n', 'Gruß')).toEqual(['d#000000'])
  // Der alte Verlauf ist der erste Chat.
  const [chat] = store.chats('n')
  expect(chat?.name).toBe('Frage')
  expect(store.answers(chat?.id ?? '')[0]).toMatchObject({
    id: 'm',
    segments: [],
  })
  // Fremdschlüssel gelten wieder und zeigen auf die neue Tabelle.
  store.deleteSource('s')
  expect(store.documentText('d')).toBeNull()
  store.close()
  const after = new DatabaseSync(path)
  expect(after.prepare('SELECT document_text_id, quoted FROM citation').all()).toEqual([
    { document_text_id: null, quoted: 'Grüße' },
  ])
  after.close()
})

it('findet Stichwörter nur in ausgewählten Fassungen des Notebooks und vergisst Gelöschtes', async () => {
  const t = setup()
  const id = await t.importText('a.txt', 'Die Wartungen des KZ-12 übernimmt die Werkstatt.')
  const found = () => t.store.keywordHits(t.notebookId, 'Wer macht die Wartung am KZ12?').length
  expect(found()).toBe(1)
  expect(t.store.keywordHits(t.store.createNotebook('Zweites', t.user.id).id, 'Wartung')).toEqual(
    [],
  )
  expect(t.store.keywordHits(t.notebookId, '" OR * 🙂')).toEqual([])
  const version = t.store.version(id)
  if (!version) throw new Error()
  t.store.setSelected(version, false)
  expect(found()).toBe(0)
  t.store.setSelected(version, true)
  t.store.deleteSource(version.sourceId)
  expect(found()).toBe(0)
})
