/** Aufbau für Tests zum Wissen über HTTP: echte Datenbank und Warteschlange, das Modell ist eine Attrappe. */
import { expect } from 'vitest'
import type { AnswerModel } from '../answer/model.ts'
import { type Kind, kindOf, read } from '../claims/knowledge-fixture.ts'
import { fakeStructuredModel } from '../model/structured-fixture.ts'
import type { NotebookView } from '../shared/api.ts'
import type { KnowledgeDiffView, KnowledgeView } from '../shared/knowledge.ts'
import { createApp } from './app.ts'
import { hashPassword } from './password.ts'
import { setup } from './test-setup.ts'

const ORIGIN = 'http://ancs.test'
export const PASSWORD = 'ein langes Passwort'

export async function start(
  options: { before?: (kind: Kind) => void; off?: boolean; model?: AnswerModel } = {},
) {
  const model = fakeStructuredModel(({ user }) => {
    options.before?.(kindOf(user))
    return read(user)
  })
  const t = setup({
    passwordHash: await hashPassword(PASSWORD),
    ...(options.off ? {} : { knowledgeModel: model }),
    ...(options.model && { model: options.model }),
  })
  const app = createApp({
    ...t,
    kinds: ['txt'],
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
  /** Meldet um. Alle weiteren Anfragen laufen unter diesem Konto. */
  async function loginAs(name: string, password = PASSWORD) {
    const login = await request('POST', '/login', { name, password })
    cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
    return login
  }
  await loginAs('lisa')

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
    app,
    loginAs,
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

export const A = '# Tarif\n\nPreis: 49 Euro'
export const B = '# Tarif\n\nPreis: 59 Euro'
export const CLARIFICATION = '# Tarif\n\n49 Euro ist ersetzt.\n\nPreis: 59 Euro'
