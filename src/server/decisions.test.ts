/** Entscheidungen über HTTP: anlegen, bestätigen, widerrufen und nie von selbst übertragen. */
import { expect, it } from 'vitest'
import type { ApiError, NotebookView } from '../shared/api.ts'
import type {
  ConflictView,
  DecisionRequest,
  DecisionView,
  KnowledgeView,
} from '../shared/knowledge.ts'
import { A, B, CLARIFICATION, start } from './knowledge-test-setup.ts'

type Test = Awaited<ReturnType<typeof start>>

const only = <T>(list: readonly T[]): T => {
  expect(list).toHaveLength(1)
  return list[0] as T
}
const last = (view: KnowledgeView) => view.decisions.at(-1) as DecisionView

const vorrang = (
  { claims: [preferred, other], relationIds }: ConflictView,
  more: { reason?: string | null; replaces?: string } = {},
): DecisionRequest => ({
  ...{ kind: 'vorrang', preferredId: preferred.id, otherId: other.id },
  ...{ reason: null, knownRelationIds: relationIds, ...more },
})
const verworfen = ({ claims: [a, b], relationIds }: ConflictView): DecisionRequest => ({
  ...{ kind: 'verworfen', claimIds: [a.id, b.id], reason: null, knownRelationIds: relationIds },
})
const decide = (t: Test, body: DecisionRequest) =>
  t.ok<KnowledgeView>('POST', `/notebooks/${t.notebookId}/decisions`, body)
const statusOf = async (t: Test, method: string, path: string, body?: unknown) =>
  (await t.request(method, path, body)).status

/** Mai sagt 49 Euro, Juni 59 Euro. */
async function withConflict() {
  const t = await start()
  const mai = await t.upload('Mai', A)
  const juni = await t.upload('Juni', B)
  return { t, mai, juni, conflict: only((await t.knowledgeOf()).conflicts) }
}

it('legt beide Arten an, der Konflikt ist dann entschieden', async () => {
  const { t, conflict } = await withConflict()
  const [a, b] = conflict.claims
  const response = await t.request(
    'POST',
    `/notebooks/${t.notebookId}/decisions`,
    vorrang(conflict, { reason: '  Laut Einkauf ' }),
  )
  expect(response.status).toBe(201)
  const view = (await response.json()) as KnowledgeView
  const decision = only(view.decisions)
  expect(decision).toMatchObject({
    ...{ kind: 'vorrang', reason: 'Laut Einkauf', revoked: false, review: null },
    claims: [
      { id: a.id, title: 'Mai', quoted: 'Preis: 49 Euro' },
      { id: b.id, title: 'Juni', quoted: 'Preis: 59 Euro' },
    ],
  })
  expect(view.conflicts).toMatchObject([
    { id: conflict.id, status: 'entschieden', preferredId: a.id, decisionId: decision.id },
  ])
  expect(view.claims.map((c) => c.state)).toEqual(['kein Widerspruch bekannt', 'überholt'])
  expect(view.revision).toBe(t.notebook().revision)
  expect(await t.knowledgeOf()).toEqual(view)

  const reopened = await t.ok<KnowledgeView>('DELETE', `/decisions/${decision.id}`)
  const dismissed = await decide(t, verworfen(only(reopened.conflicts)))
  expect(dismissed.conflicts).toMatchObject([
    { status: 'entschieden', preferredId: null, decisionId: last(dismissed).id },
  ])
  expect(dismissed.claims.map((c) => c.state)).toEqual([
    'kein Widerspruch bekannt',
    'kein Widerspruch bekannt',
  ])
})

it('weist ungültige Anfragen ab und legt nichts an', async () => {
  const { t, conflict } = await withConflict()
  const valid = vorrang(conflict)
  const [a, b] = conflict.claims
  const path = `/notebooks/${t.notebookId}/decisions`
  const base = { reason: null, knownRelationIds: [] }
  for (const body of [
    {},
    { ...valid, kind: 'sonstiges' },
    { ...valid, otherId: undefined },
    { ...valid, reason: 5 },
    { ...valid, reason: undefined },
    { ...valid, reason: 'x'.repeat(2001) },
    { ...valid, knownRelationIds: undefined },
    { ...valid, knownRelationIds: [1] },
    { ...valid, replaces: null },
    { ...valid, otherId: a.id },
    { ...base, kind: 'verworfen', claimIds: [a.id] },
    { ...base, kind: 'verworfen', claimIds: [a.id, b.id, a.id] },
    { ...base, kind: 'verworfen', claimIds: [a.id, a.id] },
    { ...base, kind: 'verworfen', preferredId: a.id, otherId: b.id },
  ]) {
    expect(await statusOf(t, 'POST', path, body), JSON.stringify(body)).toBe(400)
  }
  expect((await t.knowledgeOf()).decisions).toEqual([])

  const { id } = only((await decide(t, valid)).decisions)
  for (const body of [{}, { knownRelationIds: 'x' }, { knownRelationIds: [null] }]) {
    expect(await statusOf(t, 'POST', `/decisions/${id}/confirm`, body)).toBe(400)
  }
  expect(t.logs).toEqual([])
})

it('antwortet auf fremde IDs wie auf unbekannte', async () => {
  const { t, conflict } = await withConflict()
  const { id: other } = await t.ok<NotebookView>('POST', '/notebooks', { name: 'Anderes' })
  await t.upload('Mai', A, undefined, other)
  await t.upload('Juni', B, undefined, other)
  const foreign = only((await t.knowledgeOf(other)).conflicts)
  const foreignView = await t.ok<KnowledgeView>(
    'POST',
    `/notebooks/${other}/decisions`,
    vorrang(foreign),
  )
  const foreignDecision = only(foreignView.decisions).id

  const path = `/notebooks/${t.notebookId}/decisions`
  const answer = async (body: unknown) => {
    const response = await t.request('POST', path, body)
    return [response.status, ((await response.json()) as ApiError).error]
  }
  const valid = vorrang(conflict)
  const unknownClaim = await answer({ ...valid, otherId: 'gibt-es-nicht' })
  expect(unknownClaim[0]).toBe(404)
  expect(await answer({ ...valid, otherId: foreign.claims[1].id })).toEqual(unknownClaim)
  const unknownDecision = await answer({ ...valid, replaces: 'gibt-es-nicht' })
  expect(unknownDecision[0]).toBe(404)
  expect(await answer({ ...valid, replaces: foreignDecision })).toEqual(unknownDecision)

  expect(await statusOf(t, 'POST', '/notebooks/gibt-es-nicht/decisions', valid)).toBe(404)
  expect(await statusOf(t, 'DELETE', '/decisions/gibt-es-nicht')).toBe(404)
  const confirm = { knownRelationIds: [] }
  expect(await statusOf(t, 'POST', '/decisions/gibt-es-nicht/confirm', confirm)).toBe(404)

  expect((await t.knowledgeOf()).decisions).toEqual([])
  expect(await t.knowledgeOf(other)).toEqual(foreignView)
})

it('legt sie bei einer neuen Relation wieder vor, bis der Nutzer genau diese gesehen hat', async () => {
  const { t, conflict } = await withConflict()
  const { id } = only((await decide(t, vorrang(conflict))).decisions)
  await t.upload('Klarstellung', CLARIFICATION)
  const before = await t.knowledgeOf()
  const { review } = only(before.decisions)
  expect(review?.cause).toBe('neue Relation')
  const shown = review?.candidates.flatMap((c) => c.relationIds) ?? []
  expect(shown.length).toBeGreaterThan(conflict.relationIds.length)

  // Ein Fenster von vorher kennt die neue Relation nicht. Unbekannte IDs stören nicht.
  const confirm = (knownRelationIds: string[]) =>
    t.ok<KnowledgeView>('POST', `/decisions/${id}/confirm`, { knownRelationIds })
  const stale = await confirm([...conflict.relationIds, 'gibt-es-nicht'])
  expect(only(stale.decisions).review).toEqual(review)

  const confirmed = await confirm(shown)
  expect(only(confirmed.decisions)).toMatchObject({ id, revoked: false, review: null })
  expect(confirmed.revision).toBeGreaterThan(before.revision)
  expect(confirmed.conflicts.find((c) => c.id === conflict.id)?.decisionId).toBe(id)

  await t.upload('August', '# Tarif\n\nPreis: 69 Euro')
  expect(only((await t.knowledgeOf()).decisions).review?.cause).toBe('neue Relation')
})

it('überträgt sie nie auf eine neue Fassung, erst die erneute Bestätigung schließt die alte', async () => {
  const { t, mai, conflict } = await withConflict()
  const old = only((await decide(t, vorrang(conflict, { reason: 'Laut Einkauf' }))).decisions)
  const next = await t.upload('Mai', '# Tarif\n\nPreis: 51 Euro', mai.sourceId)

  const view = await t.knowledgeOf()
  const candidate = only(view.conflicts)
  expect(candidate).toMatchObject({ status: 'offen', decisionId: null })
  const pending = only(view.decisions)
  expect(pending).toMatchObject({ id: old.id, revoked: false, reason: 'Laut Einkauf' })
  expect(pending.claims).toEqual(old.claims)
  expect(pending.review?.cause).toBe('Aussage ersetzt')
  // Vorn steht die Nachfolgerin der bevorzugten Aussage, auch wenn der Bestand anders ordnet.
  const proposed = only(pending.review?.candidates ?? [])
  expect(proposed.id).toBe(candidate.id)
  expect(proposed.claims.map((c) => [c.value, c.place.versionId === next.id])).toEqual([
    ['51 Euro', true],
    ['59 Euro', false],
  ])

  // Abhaken reicht nicht: Die Entscheidung steht noch auf der alten Aussage.
  const checked = await t.ok<KnowledgeView>('POST', `/decisions/${old.id}/confirm`, {
    knownRelationIds: proposed.relationIds,
  })
  expect(only(checked.decisions).review?.cause).toBe('Aussage ersetzt')
  expect(only(checked.conflicts).status).toBe('offen')

  const again = await decide(t, vorrang(proposed, { reason: 'Laut Einkauf', replaces: old.id }))
  expect(again.decisions).toMatchObject([
    { id: old.id, revoked: true, review: null, claims: old.claims, reason: 'Laut Einkauf' },
    { revoked: false, review: null, claims: [{ value: '51 Euro' }, { value: '59 Euro' }] },
  ])
  expect(only(again.conflicts)).toMatchObject({
    status: 'entschieden',
    preferredId: proposed.claims[0].id,
    decisionId: last(again).id,
  })
})

it('findet die Nachfolgerin über mehrere Fassungen und wenn der Wortlaut gleich blieb', async () => {
  const { t, juni, conflict } = await withConflict()
  await decide(t, verworfen(conflict))
  await t.upload('Juni', `${B}\n\n# Ende\n\nFrist: 4 Wochen`, juni.sourceId)
  const third = await t.upload('Juni', '# Tarif\n\nPreis: 61 Euro', juni.sourceId)
  const { review } = only((await t.knowledgeOf()).decisions)
  expect(review?.cause).toBe('Aussage ersetzt')
  expect(only(review?.candidates ?? []).claims).toMatchObject([
    { value: '49 Euro' },
    { value: '61 Euro', place: { versionId: third.id } },
  ])
})

it('rät nicht, wenn die neue Fassung kein bekanntes Gegenstück hat', async () => {
  const { t, mai, conflict } = await withConflict()
  const { id } = only((await decide(t, vorrang(conflict))).decisions)
  // „Frist“ hat denselben Gegenstand wie „Preis“, ist aber keine Nachfolgerin.
  const next = await t.upload('Mai', '# Ende\n\nFrist: 4 Wochen', mai.sourceId)
  const view = await t.knowledgeOf()
  expect(view.conflicts).toEqual([])
  expect(only(view.decisions)).toMatchObject({
    ...{ id, revoked: false, review: { cause: 'Aussage ersetzt', candidates: [] } },
  })

  // Gilt wieder die alte Fassung, gilt auch die Entscheidung.
  await t.select(next.id, false)
  expect(only((await t.knowledgeOf()).decisions).review).toBeNull()
  await t.select(mai.id, true)
  const back = await t.knowledgeOf()
  expect(only(back.conflicts)).toMatchObject({ status: 'entschieden', decisionId: id })
  expect(only(back.decisions).review).toBeNull()
})

it('legt sie auch vor, wenn beide Seiten neu erschlossen sind', async () => {
  const { t, mai, juni, conflict } = await withConflict()
  const old = only((await decide(t, vorrang(conflict))).decisions)
  for (const { id } of [mai, juni]) t.knowledge?.enqueue(id, true)
  await t.idle()
  const view = await t.knowledgeOf()
  const current = only(view.conflicts)
  expect(current.claims.map((c) => c.id)).not.toContain(old.claims[0].id)
  expect(current.claims.map((c) => c.id)).not.toContain(old.claims[1].id)
  const pending = only(view.decisions)
  expect(pending.claims).toEqual(old.claims)
  const proposed = only(pending.review?.candidates ?? [])
  expect(proposed.id).toBe(current.id)
  expect(proposed.claims.map((c) => c.place.title)).toEqual(['Mai', 'Juni'])
  // Ein Fenster von vorher entscheidet nicht mehr über die abgelösten Aussagen.
  const stale = vorrang(conflict, { replaces: old.id })
  expect(await statusOf(t, 'POST', `/notebooks/${t.notebookId}/decisions`, stale)).toBe(404)
  expect(await t.knowledgeOf()).toEqual(view)
  const again = await decide(t, vorrang(proposed, { replaces: old.id }))
  expect(again.decisions.map((d) => d.revoked)).toEqual([true, false])
  expect(only(again.conflicts).status).toBe('entschieden')
})

it('ersetzt keine schon widerrufene Entscheidung und lässt beim Scheitern die alte stehen', async () => {
  const { t, conflict } = await withConflict()
  const { id } = only((await decide(t, vorrang(conflict))).decisions)
  const path = `/notebooks/${t.notebookId}/decisions`
  const body = vorrang(conflict, { replaces: id })
  expect(await statusOf(t, 'POST', path, { ...body, otherId: 'gibt-es-nicht' })).toBe(404)
  expect(only((await t.knowledgeOf()).decisions)).toMatchObject({ id, revoked: false })

  await t.ok('DELETE', `/decisions/${id}`)
  expect(await statusOf(t, 'POST', path, body)).toBe(409)
  expect((await t.knowledgeOf()).decisions).toHaveLength(1)
})

it('lässt zwei gegensätzliche Entscheidungen nicht wirken und meldet beide', async () => {
  const { t, conflict } = await withConflict()
  const [a, b] = conflict.claims
  await decide(t, vorrang(conflict))
  const view = await decide(t, vorrang({ ...conflict, claims: [b, a] }))
  expect(only(view.conflicts)).toMatchObject({ status: 'offen', preferredId: null })
  expect(view.decisions).toHaveLength(2)
  for (const { review } of view.decisions) {
    expect(review?.candidates.map((c) => c.id)).toEqual([conflict.id])
  }
  const [first] = view.decisions
  const solved = await t.ok<KnowledgeView>('DELETE', `/decisions/${first?.id}`)
  expect(only(solved.conflicts)).toMatchObject({ status: 'entschieden', preferredId: b.id })
  expect(solved.decisions.map((d) => d.review)).toEqual([null, null])
})

it('öffnet den Konflikt beim Widerruf wieder, ein zweiter Widerruf scheitert', async () => {
  const { t, conflict } = await withConflict()
  const { id } = only((await decide(t, vorrang(conflict))).decisions)
  const view = await t.ok<KnowledgeView>('DELETE', `/decisions/${id}`)
  expect(only(view.conflicts)).toEqual(conflict)
  expect(only(view.decisions)).toMatchObject({ id, revoked: true, review: null })
  expect(await statusOf(t, 'DELETE', `/decisions/${id}`)).toBe(409)
  const confirm = { knownRelationIds: conflict.relationIds }
  expect(await statusOf(t, 'POST', `/decisions/${id}/confirm`, confirm)).toBe(409)
  expect(await t.knowledgeOf()).toEqual(view)
})

it('behält den Wortlaut, wenn erst eine und dann beide Quellen gelöscht sind', async () => {
  const { t, mai, juni, conflict } = await withConflict()
  const view = await decide(t, vorrang(conflict, { reason: 'Laut Einkauf' }))
  const { id, claims } = only(view.decisions)
  for (const { sourceId } of [juni, mai]) {
    await t.ok('DELETE', `/sources/${sourceId}`)
    const after = await t.knowledgeOf()
    expect(after.conflicts).toEqual([])
    expect(only(after.decisions)).toMatchObject({
      ...{ id, claims, reason: 'Laut Einkauf', revoked: false },
      review: { cause: 'Aussage ersetzt', candidates: [] },
    })
  }
  const revoked = await t.ok<KnowledgeView>('DELETE', `/decisions/${id}`)
  expect(only(revoked.decisions)).toMatchObject({ claims, revoked: true, review: null })
})

it('verlangt eine Anmeldung', async () => {
  const { t, conflict } = await withConflict()
  const { id } = only((await decide(t, vorrang(conflict))).decisions)
  await t.ok('POST', '/logout')
  const path = `/notebooks/${t.notebookId}/decisions`
  expect(await statusOf(t, 'POST', path, vorrang(conflict))).toBe(401)
  expect(await statusOf(t, 'POST', `/decisions/${id}/confirm`, { knownRelationIds: [] })).toBe(401)
  expect(await statusOf(t, 'DELETE', `/decisions/${id}`)).toBe(401)
  expect(only(t.store.claims.decisions(t.notebookId)).revoked).toBe(false)
})
