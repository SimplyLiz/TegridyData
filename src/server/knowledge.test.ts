/** Wissen über HTTP: echte Datenbank und Warteschlange, das Modell ist eine Attrappe. */
import { expect, it } from 'vitest'
import type { AnswerModel } from '../answer/model.ts'
import { type Kind, kindOf, read } from '../claims/knowledge-fixture.ts'
import { StructuredModelError } from '../model/structured.ts'
import { FAKE_USAGE, fakeStructuredModel } from '../model/structured-fixture.ts'
import type { NotebookView } from '../shared/api.ts'
import type {
  DiffEntry,
  KnowledgeDiffView,
  KnowledgeRunView,
  KnowledgeView,
} from '../shared/knowledge.ts'
import { createApp } from './app.ts'
import { hashPassword } from './password.ts'
import { setup } from './test-setup.ts'

const ORIGIN = 'http://everlast.test'
const PASSWORD = 'ein langes Passwort'

async function start(
  options: { before?: (kind: Kind) => void; off?: boolean; model?: AnswerModel } = {},
) {
  const model = fakeStructuredModel(({ user }) => {
    options.before?.(kindOf(user))
    return read(user)
  })
  const t = setup({
    ...(options.off ? {} : { knowledgeModel: model }),
    ...(options.model && { model: options.model }),
  })
  const app = createApp({
    ...t,
    kinds: ['txt'],
    passwordHash: await hashPassword(PASSWORD),
    secureCookie: false,
    trustProxy: true,
    webRoot: t.dir,
  })
  let cookie = ''
  const request = (method: string, path: string, body?: unknown) =>
    app.request(`${ORIGIN}/api${path}`, {
      method,
      headers: {
        cookie,
        origin: ORIGIN,
        'x-forwarded-for': '10.0.0.1',
        ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: body instanceof FormData ? body : JSON.stringify(body) }),
    })
  async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await request(method, path, body)
    expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true)
    return (await response.json()) as T
  }
  const login = await request('POST', '/login', { password: PASSWORD })
  cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''

  const idle = async () => {
    await t.imports.idle()
    await t.knowledge?.idle()
  }
  /** Lädt hoch, wartet und gibt die IDs der neuen Fassung zurück. */
  async function upload(title: string, text: string, sourceId?: string, notebook = t.notebookId) {
    const body = new FormData()
    body.set('file', new File([text], `${title}.txt`))
    if (sourceId) body.set('sourceId', sourceId)
    const known = new Set(
      t.store.notebook(notebook)?.sources.flatMap((s) => s.versions.map((v) => v.id)),
    )
    const view = await ok<NotebookView>('POST', `/notebooks/${notebook}/sources`, body)
    await idle()
    for (const source of view.sources) {
      const version = source.versions.find((v) => !known.has(v.id))
      if (version) return { id: version.id, sourceId: source.id }
    }
    throw new Error('Keine neue Fassung')
  }
  return {
    ...t,
    request,
    ok,
    idle,
    upload,
    requests: model.requests,
    select: (id: string, selected: boolean) =>
      ok<NotebookView>('PATCH', `/versions/${id}`, { selected }),
    knowledgeOf: (id = t.notebookId) => ok<KnowledgeView>('GET', `/notebooks/${id}/knowledge`),
    diff: (id: string) => ok<KnowledgeDiffView>('GET', `/versions/${id}/diff`),
  }
}

const A = '# Tarif\n\nPreis: 49 Euro'
const B = '# Tarif\n\nPreis: 59 Euro'
const CLARIFICATION = '# Tarif\n\n49 Euro ist ersetzt.\n\nPreis: 59 Euro'

const short = ({ kind, before, after }: DiffEntry) => [
  kind,
  before && [before.value, before.state],
  after && [after.value, after.state],
]
const statuses = (view: KnowledgeView) => view.conflicts.map((c) => c.status)

it('öffnet und löst einen Konflikt, je nachdem, welche Dokumente dabei sind', async () => {
  const t = await start()
  const a = await t.upload('Mai', A)
  const b = await t.upload('Juni', B)

  const open = await t.knowledgeOf()
  expect(open.available).toBe(true)
  expect(open.revision).toBe(t.notebook().revision)
  expect(open.runs.map((r) => [r.versionId, r.status, r.done, r.total])).toEqual([
    [a.id, 'fertig', 1, 1],
    [b.id, 'fertig', 1, 1],
  ])
  expect(open.conflicts).toMatchObject([
    { status: 'offen', preferredId: null, evidence: [], decisionId: null },
  ])
  const [first] = open.conflicts[0]?.claims ?? []
  expect(first).toMatchObject({
    value: '49 Euro',
    state: 'umstritten',
    active: true,
    place: {
      ...{ sourceId: a.sourceId, versionId: a.id, title: 'Mai', kind: 'txt', page: null },
      ...{ start: A.indexOf('Preis'), end: A.length, quoted: 'Preis: 49 Euro' },
    },
  })
  expect((await t.diff(b.id)).entries.map(short)).toEqual([
    ['widerspricht', ['49 Euro', 'kein Widerspruch bekannt'], ['59 Euro', 'umstritten']],
  ])

  const c = await t.upload('Klarstellung', CLARIFICATION)
  const isResolved = async () => {
    const view = await t.knowledgeOf()
    const conflict = view.conflicts.find((x) => x.id === open.conflicts[0]?.id)
    expect(conflict).toMatchObject({
      status: 'aufgelöst',
      evidence: [{ versionId: c.id, title: 'Klarstellung', quoted: '49 Euro ist ersetzt.' }],
    })
    expect(conflict?.preferredId).toBe(conflict?.claims[1].id)
    expect(statuses(view)).not.toContain('offen')
  }
  await isResolved()
  const diff = await t.diff(c.id)
  expect(diff).toMatchObject({ title: 'Klarstellung', run: { status: 'fertig' } })
  const entry = diff.entries.find((e) => e.conflict?.id === open.conflicts[0]?.id)
  expect(entry && short(entry)).toEqual([
    'klärt',
    ['49 Euro', 'umstritten'],
    ['59 Euro', 'kein Widerspruch bekannt'],
  ])
  expect(entry?.conflict?.evidence).toMatchObject([{ versionId: c.id }])

  await t.select(c.id, false)
  expect(statuses(await t.knowledgeOf())).toEqual(['offen'])
  await t.select(c.id, true)
  await isResolved()
  await t.ok('DELETE', `/sources/${c.sourceId}`)
  const after = await t.knowledgeOf()
  expect(statuses(after)).toEqual(['offen'])
  expect(after.runs).toHaveLength(2)
  expect(t.logs).toEqual([])
})

it('zeigt beim neuen Zeitraum eine Änderung und keinen Konflikt, auch mit beiden Fassungen', async () => {
  const t = await start()
  const old = await t.upload('Preise', '# Tarif\n\nPreis: 54 Euro (2026)')
  const next = await t.upload('Preise', '# Tarif\n\nPreis: 62 Euro (2027)', old.sourceId)
  const changed = [
    'geändert',
    ['54 Euro', 'kein Widerspruch bekannt'],
    ['62 Euro', 'kein Widerspruch bekannt'],
  ]
  expect((await t.diff(next.id)).entries.map(short)).toEqual([changed])
  expect((await t.knowledgeOf()).claims.map((c) => [c.period, c.active])).toEqual([
    ['2026', false],
    ['2027', true],
  ])
  await t.select(old.id, true)
  const both = await t.knowledgeOf()
  expect(both.conflicts).toEqual([])
  expect(both.claims.map((c) => [c.active, c.state])).toEqual([
    [true, 'kein Widerspruch bekannt'],
    [true, 'kein Widerspruch bekannt'],
  ])
  expect((await t.diff(next.id)).entries.map(short)).toEqual([changed])
})

it('zeigt die alte Aussage im Diff in ihrem Zustand vor der neuen Fassung', async () => {
  const t = await start()
  const old = await t.upload('Preise', '# Tarif\n\nPreis: 54 Euro\n\n# Ende\n\nFrist: 4 Wochen')
  const next = await t.upload('Preise', '# Tarif\n\nPreis: 62 Euro', old.sourceId)
  const expected = [
    ['geändert', ['54 Euro', 'kein Widerspruch bekannt'], ['62 Euro', 'kein Widerspruch bekannt']],
    ['entfallen', ['4 Wochen', 'kein Widerspruch bekannt'], null],
  ]
  expect((await t.diff(next.id)).entries.map(short)).toEqual(expected)
  // Im heutigen Bestand misst sich der alte Preis am neuen.
  expect((await t.knowledgeOf()).claims[0]).toMatchObject({ value: '54 Euro', state: 'umstritten' })
  // Auch eine abgewählte Fassung zeigt, was sie ändern würde.
  await t.select(next.id, false)
  expect((await t.diff(next.id)).entries.map(short)).toEqual(expected)
  expect((await t.diff(old.id)).entries.map((e) => e.kind)).toEqual(['neu', 'neu'])
})

it('nennt Antworten, deren zitierte Aussage durch die Fassung den Zustand wechselt', async () => {
  const t = await start()
  await t.upload('Mai', A)
  const [claim] = (await t.knowledgeOf()).claims
  if (!claim) throw new Error('Keine Aussage')
  const { documentTextId, versionId, title, kind, start: from, end, quoted } = claim.place
  const citation = { id: 'z1', documentTextId, versionId, title, kind, start: from, end, quoted }
  const answer = (question: string, state: typeof claim.state) => {
    const { id } = t.store.createAnswer(t.chat.id, {
      ...{ question, searchStatus: 'ok', model: 'test', revision: 1, versionIds: [versionId] },
    })
    const cited = { ...citation, id: `zitat-${id}`, page: null }
    t.store.finishAnswer(id, [{ text: 'x', citations: [cited], invalidCitation: false }], null, {
      found: [],
      cited: [{ citationId: cited.id, claimId: claim.id, state }],
    })
    return id
  }
  const early = answer('Was kostet es?', 'kein Widerspruch bekannt')
  answer('Und jetzt?', 'umstritten')
  const b = await t.upload('Juni', B)
  expect((await t.diff(b.id)).affectedAnswers).toEqual([
    { answerId: early, chatId: t.chat.id, question: 'Was kostet es?' },
  ])
})

it('liest Entscheidungen und legt sie bei einer neuen Relation wieder vor', async () => {
  const t = await start()
  await t.upload('Mai', A)
  await t.upload('Juni', B)
  const [conflict] = (await t.knowledgeOf()).conflicts
  if (!conflict) throw new Error('Kein Konflikt')
  const [a, b] = conflict.claims
  const id = t.store.claims.createDecision(t.notebookId, {
    ...{ kind: 'vorrang', preferredId: a.id, otherId: b.id, reason: 'Laut Einkauf' },
    knownRelationIds: conflict.relationIds,
  })
  const decided = await t.knowledgeOf()
  expect(decided.conflicts).toMatchObject([
    { id: conflict.id, status: 'entschieden', preferredId: a.id, decisionId: id },
  ])
  expect(decided.decisions).toMatchObject([
    {
      id,
      reason: 'Laut Einkauf',
      revoked: false,
      review: null,
      claims: [{ id: a.id }, { id: b.id }],
    },
  ])
  expect(decided.decisions[0]?.claims[0]).not.toHaveProperty('sourceId')

  await t.upload('Klarstellung', CLARIFICATION)
  const [review] = (await t.knowledgeOf()).decisions
  expect(review?.review?.cause).toBe('neue Relation')
  expect(review?.review?.candidates.map((c) => c.id)).toContain(conflict.id)

  t.store.claims.revokeDecision(id as string)
  expect((await t.knowledgeOf()).decisions[0]).toMatchObject({ revoked: true, review: null })
})

it('schlägt nach dem Neuerschließen den Konflikt der Nachfolgerin vor', async () => {
  const t = await start()
  const a = await t.upload('Mai', A)
  await t.upload('Juni', B)
  const [conflict] = (await t.knowledgeOf()).conflicts
  if (!conflict) throw new Error('Kein Konflikt')
  const claimIds: [string, string] = [conflict.claims[0].id, conflict.claims[1].id]
  t.store.claims.createDecision(t.notebookId, {
    ...{ kind: 'verworfen', claimIds, reason: null, knownRelationIds: conflict.relationIds },
  })
  t.knowledge?.enqueue(a.id, true)
  await t.idle()
  const view = await t.knowledgeOf()
  expect(view.conflicts).toMatchObject([{ status: 'offen' }])
  expect(view.conflicts[0]?.id).not.toBe(conflict.id)
  expect(view.decisions[0]?.review).toEqual({
    cause: 'Aussage ersetzt',
    candidates: view.conflicts,
  })
})

it('setzt einen gescheiterten Lauf fort', async () => {
  let isDown = true
  const t = await start({
    before: () => {
      if (isDown) throw new StructuredModelError('anfrage', 'nicht erreichbar', FAKE_USAGE)
    },
  })
  const { id } = await t.upload('Mai', A)
  expect(t.versionView(id)).toMatchObject({ import: { status: 'durchsuchbar' } })
  const failed = await t.knowledgeOf()
  expect(failed.runs).toMatchObject([{ status: 'fehler', retryable: true }])
  expect(failed.runs[0]?.error).toContain('nicht erreichbar')
  expect((await t.diff(id)).run).toMatchObject({ status: 'fehler' })

  isDown = false
  const response = await t.request('POST', `/versions/${id}/knowledge/retry`)
  expect(response.status).toBe(202)
  expect((await response.json()) as KnowledgeRunView).toMatchObject({
    versionId: id,
    status: 'wartet',
    error: null,
  })
  await t.idle()
  expect((await t.knowledgeOf()).runs).toMatchObject([{ status: 'fertig' }])
  expect((await t.request('POST', `/versions/${id}/knowledge/retry`)).status).toBe(409)
})

it('lässt ohne Modell alles andere wie bisher', async () => {
  const t = await start({ off: true })
  const { id } = await t.upload('Mai', A)
  expect(t.versionView(id)).toMatchObject({ selected: true, import: { status: 'durchsuchbar' } })
  const empty = { runs: [], claims: [], conflicts: [], decisions: [], available: false }
  expect(await t.knowledgeOf()).toEqual({ revision: t.notebook().revision, ...empty })
  expect(await t.diff(id)).toMatchObject({ run: null, entries: [], affectedAnswers: [] })
  expect((await t.request('POST', `/versions/${id}/knowledge/retry`)).status).toBe(409)
  // Ein offener Lauf aus der Zeit mit Modell geht nicht weiter, also fragt auch niemand nach.
  const text = t.store.textOfVersion(id)
  t.store.claims.startRun(text?.id as string, { model: 'm', prompt: 'p' })
  expect((await t.knowledgeOf()).runs).toEqual([])
  const answer = await t.request('POST', `/chats/${t.chat.id}/questions`, { question: 'Preis?' })
  expect(await answer.text()).toContain('49 Euro')
})

it('trennt Notebooks und antwortet auf fremde wie auf unbekannte IDs', async () => {
  const t = await start()
  await t.upload('Mai', A)
  const { id: other } = await t.ok<NotebookView>('POST', '/notebooks', { name: 'Anderes' })
  const foreign = await t.upload('Juni', B, undefined, other)
  expect((await t.knowledgeOf()).claims.map((c) => c.value)).toEqual(['49 Euro'])
  expect((await t.knowledgeOf(other)).claims.map((c) => c.value)).toEqual(['59 Euro'])
  expect((await t.diff(foreign.id)).entries.map((e) => e.kind)).toEqual(['neu'])

  await t.ok('DELETE', `/notebooks/${other}`)
  const answer = async (method: string, path: string) => {
    const response = await t.request(method, path)
    return [response.status, await response.text()]
  }
  for (const [method, path] of [
    ['GET', '/notebooks/ID/knowledge'],
    ['GET', '/versions/ID/diff'],
    ['POST', '/versions/ID/knowledge/retry'],
  ] as const) {
    // Gelöscht, aus der anderen Tabelle und nie vergeben: dieselbe Antwort.
    const gone = path.includes('versions') ? foreign.id : other
    const wrongKind = path.includes('versions') ? t.notebookId : foreign.id
    const unknown = await answer(method, path.replace('ID', 'gibt-es-nicht'))
    expect(unknown[0], path).toBe(404)
    expect(await answer(method, path.replace('ID', gone))).toEqual(unknown)
    expect(await answer(method, path.replace('ID', wrongKind))).toEqual(unknown)
  }
})

it('verlangt eine Anmeldung', async () => {
  const t = await start()
  const { id } = await t.upload('Mai', A)
  await t.ok('POST', '/logout')
  expect((await t.request('GET', `/notebooks/${t.notebookId}/knowledge`)).status).toBe(401)
  expect((await t.request('GET', `/versions/${id}/diff`)).status).toBe(401)
  expect((await t.request('POST', `/versions/${id}/knowledge/retry`)).status).toBe(401)
})

it('gleicht nach einem angenommenen Vorschlag mit der neuen Vorgängerin ab', async () => {
  const t = await start()
  const text = (price: string) =>
    `# Tarif\n\nDer Tarif gilt für alle Verträge ab Januar.\n\nPreis: ${price} Euro\n\n# Ende\n\nFrist: 4 Wochen`
  const old = await t.upload('Preise', text('54'))
  const next = await t.upload('Preise v2', text('62').replace('\n\n# Ende\n\nFrist: 4 Wochen', ''))
  expect((await t.diff(next.id)).entries.map((e) => e.kind)).toEqual(['widerspricht'])
  expect(t.notebook().sources.find((s) => s.id === next.sourceId)?.suggestion).not.toBeNull()
  await t.ok('POST', `/sources/${next.sourceId}/suggestion`, { accept: true })
  await t.idle()
  expect((await t.diff(next.id)).entries.map((e) => [e.kind, e.before?.value])).toEqual([
    ['geändert', '54 Euro'],
    ['entfallen', '4 Wochen'],
  ])
  expect((await t.knowledgeOf()).runs.map((r) => r.versionId)).toEqual([old.id, next.id])
})

it('wartet mit dem Erschließen, bis keine Frage mehr läuft', async () => {
  const gate = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  const t = await start({
    model: {
      name: 'test',
      async *answer() {
        asked.resolve()
        await gate.promise
        yield { type: 'text', text: 'Antwort' }
        yield { type: 'stop', reason: 'fertig' }
      },
    },
  })
  await t.upload('Mai', A)
  const before = t.requests.length
  const question = t.request('POST', `/chats/${t.chat.id}/questions`, { question: 'Preis?' })
  const reading = Promise.resolve(question).then((response) => response.text())
  await asked.promise
  t.register('Juni.txt', B)
  t.imports.wake(t.notebookId)
  await t.imports.idle()
  await new Promise((done) => setTimeout(done, 20))
  expect(t.requests.length).toBe(before)
  expect((await t.knowledgeOf()).runs.at(-1)?.status).toBe('laeuft')
  gate.resolve()
  await reading
  await t.idle()
  expect(statuses(await t.knowledgeOf())).toEqual(['offen'])
})
