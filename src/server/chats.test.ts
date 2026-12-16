import { expect, it } from 'vitest'
import type { AnswerModel, Turn } from '../answer/model.ts'
import type { ChatView } from '../shared/api.ts'
import { createApp } from './app.ts'
import { hashPassword } from './password.ts'
import { setup } from './test-setup.ts'

const ignore = async () => {}
const signal = () => new AbortController().signal

async function start(model?: AnswerModel) {
  const t = setup({
    passwordHash: await hashPassword('ein langes Passwort'),
    ...(model && { model }),
  })
  const app = createApp({
    ...t,
    kinds: ['txt'],
    secureCookie: false,
    trustProxy: true,
    webRoot: t.dir,
  })
  const login = await app.request('http://ancs.test/api/login', {
    method: 'POST',
    headers: {
      origin: 'http://ancs.test',
      'content-type': 'application/json',
      'x-forwarded-for': '10.0.0.1',
    },
    body: JSON.stringify({ name: 'lisa', password: 'ein langes Passwort' }),
  })
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
  const request = (method: string, path: string, json?: unknown) =>
    app.request(`http://ancs.test/api${path}`, {
      method,
      headers: { cookie, origin: 'http://ancs.test', 'content-type': 'application/json' },
      ...(json !== undefined && { body: JSON.stringify(json) }),
    })
  const chats = async () =>
    (await (await request('GET', `/notebooks/${t.notebookId}/chats`)).json()) as ChatView[]
  const create = async () =>
    (await (await request('POST', `/notebooks/${t.notebookId}/chats`)).json()) as ChatView
  return { ...t, request, chats, create }
}

it('ein Notebook beginnt mit einem Chat, und leere sammeln sich nicht an', async () => {
  const t = await start()
  expect(await t.chats()).toEqual([t.chat])
  expect(await t.create()).toEqual(t.chat)

  await t.answers.ask(t.chat, ` Wie viel\n Urlaub? ${'x'.repeat(200)}`, signal(), ignore)
  expect((await t.chats())[0]?.name).toBe(`Wie viel Urlaub? ${'x'.repeat(83)}`)
  const second = await t.create()
  expect(second.id).not.toBe(t.chat.id)
  expect((await t.chats()).map((chat) => chat.id)).toEqual([second.id, t.chat.id])
})

it('zuletzt benutzte Chats stehen oben', async () => {
  const t = await start()
  await t.answers.ask(t.chat, 'Eins', signal(), ignore)
  const second = await t.create()
  await t.answers.ask(second, 'Zwei', signal(), ignore)
  expect((await t.chats()).map((chat) => chat.name)).toEqual(['Zwei', 'Eins'])
  await t.answers.ask(t.chat, 'Drei', signal(), ignore)
  expect((await t.chats()).map((chat) => chat.name)).toEqual(['Eins', 'Zwei'])
})

it('das Modell sieht nur den Verlauf des eigenen Chats', async () => {
  const seen: Turn[][] = []
  const t = await start({
    name: 'test',
    async *answer(request) {
      seen.push(request.history)
      yield { type: 'text', text: 'Antwort' }
      yield { type: 'segment_end' }
      yield { type: 'stop', reason: 'fertig' }
    },
  })
  await t.importText('a.txt', 'Urlaub sind 30 Tage.')
  await t.answers.ask(t.chat, 'Urlaub?', signal(), ignore)
  const second = await t.create()
  await t.answers.ask(second, 'Tage?', signal(), ignore)
  await t.answers.ask(t.chat, 'Und 30?', signal(), ignore)
  expect(seen.map((history) => history.map((turn) => turn.question))).toEqual([[], [], ['Urlaub?']])
  expect(t.store.answers(second.id).map((answer) => answer.question)).toEqual(['Tage?'])
})

it('umbenennen und löschen; nach dem letzten beginnt ein neuer', async () => {
  const t = await start()
  await t.answers.ask(t.chat, 'Eins', signal(), ignore)
  const renamed = await t.request('PATCH', `/chats/${t.chat.id}`, { name: ' Urlaub ' })
  expect(await renamed.json()).toEqual({ ...t.chat, name: 'Urlaub' })
  await t.answers.ask(t.chat, 'Zwei', signal(), ignore)
  expect((await t.chats())[0]?.name).toBe('Urlaub')

  const rest = (await (await t.request('DELETE', `/chats/${t.chat.id}`)).json()) as ChatView[]
  expect(rest).toEqual([{ id: expect.any(String), notebookId: t.notebookId, name: null }])
  expect(rest[0]?.id).not.toBe(t.chat.id)
  expect(t.store.answers(t.chat.id)).toEqual([])
})

it('unbekannte Chats ergeben 404', async () => {
  const t = await start()
  for (const [method, path, json] of [
    ['GET', '/chats/x/answers'],
    ['POST', '/chats/x/questions', { question: 'Frage' }],
    ['PATCH', '/chats/x', { name: 'Neu' }],
    ['DELETE', '/chats/x'],
    ['POST', '/notebooks/x/chats'],
  ] as const) {
    expect((await t.request(method, path, json)).status, `${method} ${path}`).toBe(404)
  }
})
