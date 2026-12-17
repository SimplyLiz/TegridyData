/** Mehrere Konten: Jeder sieht nur die eigenen Notebooks, in jeder Route. */
import { expect, it } from 'vitest'
import type { ChatView, NotebookView, SessionView } from '../shared/api.ts'
import type { KnowledgeView } from '../shared/knowledge.ts'
import type { User } from '../store/store.ts'
import { A, B, PASSWORD, start } from './knowledge-test-setup.ts'
import { hashPassword } from './password.ts'

const NEW_PASSWORD = 'ein neues langes Passwort'

async function withTwoUsers() {
  const t = await start()
  const passwordHash = await hashPassword(PASSWORD)
  const other = t.store.createUser({ name: 'gast', passwordHash, admin: false }) as User
  return { t, other }
}

it('fremde IDs geben in jeder Route 404 und ändern nichts', async () => {
  const { t } = await withTwoUsers()
  const mai = await t.upload('Mai', A)
  await t.upload('Juni', B)
  const { conflicts } = await t.knowledgeOf()
  const [a, b] = conflicts[0]?.claims ?? []
  if (!a || !b) throw new Error('Kein Konflikt')
  const decision = { kind: 'verworfen', claimIds: [a.id, b.id], reason: null, knownRelationIds: [] }
  const notebook = `/notebooks/${t.notebookId}`
  const decided = await t.ok<KnowledgeView>('POST', `${notebook}/decisions`, decision)
  const decisionId = decided.decisions[0]?.id
  const textId = t.versionView(mai.id).documentTextId
  const file = new FormData()
  file.set('file', new File(['Fremd'], 'fremd.txt'))

  // Muster der Route, echter Pfad, gültiger Inhalt.
  const attempts: [string, string, unknown?][] = [
    ['GET /notebooks/:id', notebook],
    ['PATCH /notebooks/:id', notebook, { name: 'Gekapert' }],
    ['DELETE /notebooks/:id', notebook],
    ['POST /notebooks/:id/sources', `${notebook}/sources`, file],
    ['DELETE /sources/:id', `/sources/${mai.sourceId}`],
    ['POST /sources/:id/suggestion', `/sources/${mai.sourceId}/suggestion`, { accept: true }],
    ['POST /versions/:id/retry', `/versions/${mai.id}/retry`],
    ['PATCH /versions/:id', `/versions/${mai.id}`, { selected: false }],
    ['GET /versions/:id/original', `/versions/${mai.id}/original`],
    ['GET /texts/:id', `/texts/${textId}`],
    ['GET /notebooks/:id/knowledge', `${notebook}/knowledge`],
    ['GET /versions/:id/diff', `/versions/${mai.id}/diff`],
    ['POST /versions/:id/knowledge/retry', `/versions/${mai.id}/knowledge/retry`],
    ['POST /notebooks/:id/decisions', `${notebook}/decisions`, decision],
    ['POST /decisions/:id/confirm', `/decisions/${decisionId}/confirm`, { knownRelationIds: [] }],
    ['DELETE /decisions/:id', `/decisions/${decisionId}`],
    ['GET /notebooks/:id/chats', `${notebook}/chats`],
    ['POST /notebooks/:id/chats', `${notebook}/chats`],
    ['PATCH /chats/:id', `/chats/${t.chat.id}`, { name: 'Gekapert' }],
    ['DELETE /chats/:id', `/chats/${t.chat.id}`],
    ['GET /chats/:id/answers', `/chats/${t.chat.id}/answers`],
    ['POST /chats/:id/questions', `/chats/${t.chat.id}/questions`, { question: 'Preis?' }],
  ]
  // Eine neue Route mit ID muss hier dazukommen.
  const routes = t.app.routes
    .filter(({ method, path }) => method !== 'ALL' && /^\/api\/(?!admin\/).*:/.test(path))
    .map(({ method, path }) => `${method} ${path.slice('/api'.length)}`)
  expect(attempts.map(([route]) => route).sort()).toEqual([...new Set(routes)].sort())

  const before = [t.notebook(), await t.knowledgeOf(), t.store.chats(t.notebookId)]
  await t.loginAs('gast')
  for (const [route, path, body] of attempts) {
    const response = await t.request(route.split(' ')[0] as string, path, body)
    expect(response.status, route).toBe(404)
  }
  await t.loginAs('lisa')
  expect([t.notebook(), await t.knowledgeOf(), t.store.chats(t.notebookId)]).toEqual(before)
  expect(t.store.answers(t.chat.id)).toEqual([])
  // Gegenprobe: Der Besitzerin antworten dieselben Pfade.
  for (const [route, path] of attempts.filter(([route]) => route.startsWith('GET'))) {
    expect((await t.request('GET', path)).status, route).toBe(200)
  }
})

it('fremde Aussagen, Quellen und Entscheidungen gehen auch nicht über das eigene Notebook', async () => {
  const { t, other } = await withTwoUsers()
  const mai = await t.upload('Mai', A)
  await t.upload('Juni', B)
  const [a, b] = (await t.knowledgeOf()).conflicts[0]?.claims ?? []
  await t.loginAs('gast')
  const own = t.store.notebooksOf(other.id)[0]?.id
  const body = {
    ...{ kind: 'verworfen', claimIds: [a?.id, b?.id], reason: null, knownRelationIds: [] },
  }
  expect((await t.request('POST', `/notebooks/${own}/decisions`, body)).status).toBe(404)
  const file = new FormData()
  file.set('file', new File(['Neu'], 'neu.txt'))
  file.set('sourceId', mai.sourceId)
  expect((await t.request('POST', `/notebooks/${own}/sources`, file)).status).toBe(404)
})

it('Listen, Anlegen und Löschen bleiben beim eigenen Konto', async () => {
  const { t } = await withTwoUsers()
  await t.loginAs('gast')
  const [first, ...rest] = await t.ok<NotebookView[]>('GET', '/notebooks')
  expect(rest).toEqual([])
  expect(first?.id).not.toBe(t.notebookId)
  // Das letzte eigene bleibt, auch wenn es fremde gibt.
  expect((await t.request('DELETE', `/notebooks/${first?.id}`)).status).toBe(409)
  const second = await t.ok<NotebookView>('POST', '/notebooks', { name: 'Zwei' })
  expect(await t.ok<ChatView[]>('GET', `/notebooks/${second.id}/chats`)).toHaveLength(1)
  const left = await t.ok<NotebookView[]>('DELETE', `/notebooks/${first?.id}`)
  expect(left.map(({ id }) => id)).toEqual([second.id])
  await t.loginAs('lisa')
  const mine = await t.ok<NotebookView[]>('GET', '/notebooks')
  expect(mine.map(({ id }) => id)).toEqual([t.notebookId])
})

it('die Anmeldung verrät nicht, ob es einen Namen gibt, und nennt das Konto', async () => {
  const { t } = await withTwoUsers()
  const wrong = await t.loginAs('gast', 'falsch')
  const unknown = await t.loginAs('niemand', 'falsch')
  expect([wrong.status, unknown.status]).toEqual([401, 401])
  expect(await wrong.json()).toEqual(await unknown.json())
  const session = (await (await t.loginAs('GAST')).json()) as SessionView
  expect(session).toMatchObject({ loggedIn: true, user: { name: 'gast', admin: false } })
  expect((await t.request('POST', '/admin/login', { password: PASSWORD })).status).toBe(403)
  expect((await t.request('GET', '/admin/usage?days=7')).status).toBe(403)
})

it('ein neues Passwort beendet nur die Sitzungen dieses Kontos', async () => {
  const { t, other } = await withTwoUsers()
  t.store.setPassword(other.id, await hashPassword(NEW_PASSWORD))
  expect((await t.request('GET', '/notebooks')).status).toBe(200)
  expect((await t.loginAs('gast')).status).toBe(401)
  expect((await t.loginAs('gast', NEW_PASSWORD)).status).toBe(200)
  t.store.setPassword(other.id, await hashPassword(PASSWORD))
  expect((await t.request('GET', '/notebooks')).status).toBe(401)
})

it('nur das erste Admin-Konto übernimmt Notebooks ohne Besitzer', async () => {
  const { t } = await withTwoUsers()
  t.store.createNotebook('Übrig', null)
  const create = (name: string, admin: boolean) =>
    t.store.createUser({ name, passwordHash: 'x', admin }) as User
  for (const user of [create('zweiter-admin', true), create('nutzer', false)]) {
    expect(t.store.notebooksOf(user.id).map(({ name }) => name)).toEqual(['Mein Notebook'])
  }
  expect(t.store.createUser({ name: 'LISA', passwordHash: 'x', admin: true })).toBeNull()
})
