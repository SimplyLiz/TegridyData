import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseMasterKey } from '../admin/crypto.ts'
import { ApiKeys } from '../admin/keys.ts'
import type { ApiKeysView } from '../shared/admin.ts'
import { MIGRATIONS } from '../store/schema.ts'
import { Store } from '../store/store.ts'
import { createApp } from './app.ts'
import { MAX_FAILURES } from './login-limit.ts'
import { hashPassword } from './password.ts'
import { setup } from './test-setup.ts'

const PASSWORD = 'richtig langes Passwort'
const ADMIN_PASSWORD = 'anderes langes Passwort'
// Erfunden, nur der Form nach Schlüssel.
const ANTHROPIC = 'sk-ant-KLARTEXT-nur-im-Test-1234'
const OPENAI = 'sk-proj-KLARTEXT-nur-im-Test-5678'
const newMasterKey = () => parseMasterKey(randomBytes(32).toString('base64'))
let passwordHash = ''
let adminPasswordHash = ''
beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD)
  adminPasswordHash = await hashPassword(ADMIN_PASSWORD)
})
afterEach(() => {
  vi.useRealTimers()
})

type Options = Parameters<typeof setup>[0] & {
  loggedOut?: boolean
  adminOff?: boolean
  noMasterKey?: boolean
}

async function start(options: Options = {}) {
  const t = setup({
    ...(!options.noMasterKey && { masterKey: newMasterKey() }),
    ...(!options.adminOff && { adminPasswordHash }),
    ...options,
  })
  const webRoot = join(t.dir, 'dist')
  mkdirSync(webRoot, { recursive: true })
  writeFileSync(join(webRoot, 'index.html'), '<title>Everlast</title>')
  const app = createApp({
    ...t,
    kinds: ['txt'],
    passwordHash,
    secureCookie: true,
    trustProxy: false,
    webRoot,
  })
  const cookies = new Map<string, string>()
  /** Alle Antworten samt Kopfzeilen, für die Suche nach Klartext. */
  const seen: string[] = []
  async function request(
    method: string,
    path: string,
    json?: unknown,
    headers: Record<string, string> = {},
  ) {
    const response = await app.request(
      path,
      {
        method,
        headers: {
          cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
          ...(method !== 'GET' && { origin: 'http://localhost' }),
          ...(json !== undefined && { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(json !== undefined && { body: JSON.stringify(json) }),
      },
      { incoming: { socket: { remoteAddress: '10.0.0.1', remotePort: 1 } } } as never,
    )
    const text = await response.text()
    const setCookie = response.headers.get('set-cookie') ?? ''
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(setCookie) ?? []
    if (name) cookies.set(name, value ?? '')
    seen.push(JSON.stringify([...response.headers]) + text)
    const isJson = response.headers.get('content-type')?.includes('json')
    return { status: response.status, setCookie, text, body: isJson ? JSON.parse(text) : null }
  }
  const login = () => request('POST', '/api/login', { password: PASSWORD })
  const adminLogin = (password = ADMIN_PASSWORD) =>
    request('POST', '/api/admin/login', { password })
  if (!options.loggedOut) {
    await login()
    if (!options.adminOff) await adminLogin()
  }
  const addKey = (provider: string, value: string) =>
    request('POST', '/api/admin/keys', { provider, value })
  return { ...t, request, login, adminLogin, addKey, cookies, seen }
}

const PROTECTED = [
  ['GET', '/api/admin/keys'],
  ['POST', '/api/admin/keys'],
  ['DELETE', '/api/admin/keys/x'],
  ['POST', '/api/admin/keys/x/test'],
  ['GET', '/api/admin/usage?days=7'],
  ['GET', '/api/admin/gibtsnicht'],
] as const

describe('Admin-Session', () => {
  it('ohne normale Session 401, ohne Admin-Session 403', async () => {
    const t = await start({ loggedOut: true })
    for (const [method, path] of [...PROTECTED, ['GET', '/api/admin/session'] as const]) {
      expect((await t.request(method, path)).status, path).toBe(401)
    }
    expect((await t.adminLogin()).status).toBe(401)
    await t.login()
    for (const [method, path] of PROTECTED) {
      expect((await t.request(method, path)).status, path).toBe(403)
    }
    expect((await t.request('GET', '/api/admin/session')).body).toEqual({
      enabled: true,
      loggedIn: false,
    })
  })

  it('setzt ein eigenes, geschütztes Cookie', async () => {
    const t = await start()
    const { status, setCookie, body } = await t.adminLogin()
    expect(status).toBe(200)
    expect(body).toEqual({ enabled: true, loggedIn: true })
    expect(setCookie).toMatch(/^everlast_admin=/)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api/admin', 'Max-Age=3600'])
      expect(setCookie.split('; ')).toContain(part)
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(200)
  })

  it('ist auch bei gleichem Passwort-Hash nicht mit der normalen Session austauschbar', async () => {
    const t = await start({ adminPasswordHash: passwordHash })
    await t.adminLogin(PASSWORD)
    const session = t.cookies.get('everlast_session') as string
    const admin = t.cookies.get('everlast_admin') as string
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(200)
    t.cookies.set('everlast_admin', session)
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(403)
    t.cookies.set('everlast_session', admin)
    expect((await t.request('GET', '/api/notebooks')).status).toBe(401)
  })

  it('gilt nur zusammen mit der normalen Session, unter der sie entstand', async () => {
    const t = await start()
    await t.login()
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(403)
  })

  it('endet mit dem Admin-Logout und mit dem normalen Logout', async () => {
    const t = await start()
    const admin = t.cookies.get('everlast_admin') as string
    expect((await t.request('POST', '/api/admin/logout')).body).toEqual({
      enabled: true,
      loggedIn: false,
    })
    t.cookies.set('everlast_admin', admin)
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(403)
    expect((await t.request('GET', '/api/notebooks')).status).toBe(200)

    const path = join(t.dir, 'logout.db')
    const u = await start({ dir: join(t.dir, 'u'), dbPath: path })
    const count = () => {
      const raw = new DatabaseSync(path)
      const row = raw.prepare('SELECT count(*) AS n FROM admin_session').get()
      raw.close()
      return row?.n
    }
    expect(count()).toBe(1)
    await u.request('POST', '/api/logout')
    expect(count()).toBe(0)
  })

  it('läuft nach einer Stunde ab, die normale Session bleibt', async () => {
    const t = await start()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 59 * 60 * 1000 })
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(200)
    vi.setSystemTime(Date.now() + 2 * 60 * 1000)
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(403)
    expect((await t.request('GET', '/api/notebooks')).status).toBe(200)
  })

  it('403 bei falschem Passwort, danach 429, ohne das normale Login zu sperren', async () => {
    const t = await start()
    for (let i = 0; i < MAX_FAILURES; i++) {
      expect((await t.adminLogin(PASSWORD)).status).toBe(403)
    }
    expect((await t.adminLogin()).status).toBe(429)
    expect((await t.login()).status).toBe(200)
  })

  it('ist ohne Admin-Hash abgeschaltet', async () => {
    const t = await start({ adminOff: true })
    expect((await t.request('GET', '/api/admin/session')).body).toEqual({
      enabled: false,
      loggedIn: false,
    })
    expect((await t.adminLogin()).status).toBe(403)
    expect((await t.request('GET', '/api/admin/keys')).status).toBe(403)
  })

  it('Herkunft und Größe werden auch hier geprüft', async () => {
    const t = await start()
    const foreign = { origin: 'https://boese.example' }
    expect((await t.request('DELETE', '/api/admin/keys/x', undefined, foreign)).status).toBe(403)
    expect((await t.addKey('openai', 'x'.repeat(70_000))).status).toBe(413)
  })

  it('liefert unter /admin die Oberfläche, ohne Login', async () => {
    const t = await start({ loggedOut: true })
    const { status, text } = await t.request('GET', '/admin')
    expect(status).toBe(200)
    expect(text).toContain('<title>Everlast</title>')
  })
})

describe('API-Schlüssel', () => {
  it('legt einen je Anbieter an, zeigt nur das Ende und ersetzt nur nach dem Löschen', async () => {
    const t = await start()
    const added = await t.addKey('anthropic', `  ${ANTHROPIC}\n`)
    expect(added.status).toBe(201)
    expect(added.body).toEqual({
      storable: true,
      keys: [
        {
          id: expect.any(String),
          provider: 'anthropic',
          last4: '1234',
          createdAt: expect.any(String),
          readable: true,
        },
      ],
    })
    expect(t.admin.keys.reveal('anthropic')).toBe(ANTHROPIC)
    expect(t.admin.keys.reveal('openai')).toBeNull()
    expect((await t.addKey('anthropic', `${ANTHROPIC}neu`)).status).toBe(409)
    expect(t.admin.keys.reveal('anthropic')).toBe(ANTHROPIC)
    expect((await t.addKey('openai', OPENAI)).status).toBe(201)

    const { id } = (added.body as ApiKeysView).keys[0] as { id: string }
    const deleted = await t.request('DELETE', `/api/admin/keys/${id}`)
    expect((deleted.body as ApiKeysView).keys.map((k) => k.provider)).toEqual(['openai'])
    expect((await t.request('DELETE', `/api/admin/keys/${id}`)).status).toBe(404)
    expect((await t.addKey('anthropic', ANTHROPIC)).status).toBe(201)
  })

  it('lehnt unplausible Schlüssel ab, ohne sie zu wiederholen', async () => {
    const t = await start()
    const bad: [string, unknown][] = [
      ['anthropic', OPENAI],
      ['openai', ANTHROPIC],
      ['openai', 'sk-KLARTEXT'],
      ['openai', `sk-KLARTEXT${'x'.repeat(600)}`],
      ['openai', 'sk-KLARTEXT mit Leerzeichen drin'],
      ['openai', 'sk-KLARTEXT\r\nx-kopfzeile: eingeschleust'],
      ['openai', 'sk-KLARTEXT\u0000​0123456789'],
      ['KLARTEXT', OPENAI],
      ['openai', { KLARTEXT: OPENAI }],
    ]
    for (const [provider, value] of bad) {
      const { status, text } = await t.request('POST', '/api/admin/keys', { provider, value })
      expect(status, text).toBe(400)
      expect(text).not.toContain('KLARTEXT')
    }
    expect(t.admin.keys.view().keys).toEqual([])
  })

  it('409 ohne Hauptschlüssel; mit falschem ist der Schlüssel nicht lesbar', async () => {
    const t = await start()
    await t.addKey('openai', OPENAI)
    const id = t.admin.keys.view().keys[0]?.id as string
    for (const masterKey of [null, newMasterKey()]) {
      const keys = new ApiKeys({ store: t.store.admin, masterKey })
      expect(keys.view()).toMatchObject({ storable: !!masterKey, keys: [{ readable: false }] })
      expect(keys.reveal('openai')).toBeNull()
      expect(await keys.test(id)).toBe('nicht_lesbar')
    }
    const u = await start({ noMasterKey: true })
    expect((await u.request('GET', '/api/admin/keys')).body).toEqual({ storable: false, keys: [] })
    expect((await u.addKey('openai', OPENAI)).status).toBe(409)
  })

  it('ein in eine andere Zeile kopiertes Chiffrat ist nicht lesbar, UPDATE ist verboten', async () => {
    const base = setup()
    const path = join(base.dir, 'db')
    const t = await start({ dir: join(base.dir, 't'), dbPath: path })
    await t.addKey('openai', OPENAI)
    const raw = new DatabaseSync(path)
    expect(() => raw.exec(`UPDATE api_key SET last4 = 'xxxx'`)).toThrow(/unveränderlich/)
    raw.exec(`INSERT INTO api_key SELECT 'kopie', 'anthropic', payload, last4, created_at
      FROM api_key`)
    raw.close()
    expect(t.admin.keys.view().keys.map((k) => [k.provider, k.readable])).toEqual([
      ['anthropic', false],
      ['openai', true],
    ])
    expect((await t.request('POST', '/api/admin/keys/kopie/test')).status).toBe(409)
  })

  it('Klartext steht in keiner Antwort, keinem Log und keiner Datei', async () => {
    const base = setup()
    const path = join(base.dir, 'db')
    const consoleCalls = (['log', 'error', 'warn'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    )
    const t = await start({
      dir: join(base.dir, 't'),
      dbPath: path,
      fetch: (_url, init) =>
        Promise.reject(new Error(`ungültige Kopfzeile ${JSON.stringify(init?.headers)}`)),
    })
    for (const [provider, value] of [
      ['anthropic', ANTHROPIC],
      ['openai', OPENAI],
    ] as const) {
      expect((await t.addKey(provider, value)).status).toBe(201)
      await t.addKey(provider, value)
    }
    for (const { id } of t.admin.keys.view().keys) {
      expect((await t.request('POST', `/api/admin/keys/${id}/test`)).body).toEqual({
        result: 'nicht_erreichbar',
      })
    }
    // Auch wenn die Datenbank beim Speichern ausfällt.
    vi.spyOn(t.store.admin, 'addApiKey').mockImplementation(() => {
      throw new Error('Datenbank voll')
    })
    expect((await t.addKey('openai', OPENAI)).status).toBe(500)
    await t.request('GET', '/api/admin/keys')

    const dbFiles = readdirSync(base.dir).filter((name) => name.startsWith('db'))
    expect(dbFiles).toContain('db-wal')
    const contents = dbFiles.map((name) => readFileSync(join(base.dir, name)).toString('latin1'))
    // Gegenprobe: Die Zeilen stehen wirklich in diesen Dateien.
    expect(contents.join()).toContain('anthropic')
    const everything = [
      ...t.seen,
      ...t.logs,
      ...contents,
      JSON.stringify(consoleCalls.map((spy) => spy.mock.calls)),
    ].join('\n')
    expect(t.logs.join()).toContain('Datenbank voll')
    expect(everything).not.toContain('KLARTEXT')
    vi.restoreAllMocks()
  })
})

describe('Schlüsseltest', () => {
  async function withKeys(doFetch: typeof fetch) {
    const t = await start({ fetch: doFetch })
    await t.addKey('anthropic', ANTHROPIC)
    await t.addKey('openai', OPENAI)
    const [anthropic, openai] = t.admin.keys.view().keys.map((k) => k.id)
    const test = (id = anthropic) => t.request('POST', `/api/admin/keys/${id}/test`)
    return { ...t, test, openai }
  }

  it('fragt nur die Modellliste ab, mit den Kopfzeilen des Anbieters', async () => {
    const doFetch = vi.fn<typeof fetch>(async () => new Response('{}'))
    const t = await withKeys(doFetch)
    expect((await t.test()).body).toEqual({ result: 'ok' })
    expect((await t.test(t.openai)).body).toEqual({ result: 'ok' })
    const common = { redirect: 'manual', signal: expect.any(AbortSignal) }
    expect(doFetch.mock.calls).toEqual([
      [
        'https://api.anthropic.com/v1/models',
        { ...common, headers: { 'x-api-key': ANTHROPIC, 'anthropic-version': '2023-06-01' } },
      ],
      [
        'https://api.openai.com/v1/models',
        { ...common, headers: { authorization: `Bearer ${OPENAI}` } },
      ],
    ])
  })

  it.each([
    [401, 'abgelehnt'],
    [403, 'abgelehnt'],
    [429, 'limit'],
    [302, 'unerwartet'],
    [500, 'unerwartet'],
  ])('HTTP %i heißt %s', async (status, result) => {
    const t = await withKeys(async () => new Response(null, { status }))
    expect((await t.test()).body).toEqual({ result })
  })

  it('bricht nach 10 Sekunden ab', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      return AbortSignal.abort(new DOMException('zu spät', 'TimeoutError'))
    })
    const t = await withKeys(async (_url, init) => {
      init?.signal?.throwIfAborted()
      return new Response('{}')
    })
    expect((await t.test()).body).toEqual({ result: 'timeout' })
    expect(timeout).toHaveBeenCalledWith(10_000)
    timeout.mockRestore()
  })

  it('404 bei unbekannter ID, 429 nach zu vielen Tests', async () => {
    const doFetch = vi.fn<typeof fetch>(async () => new Response('{}'))
    const t = await withKeys(doFetch)
    expect((await t.test('gibtsnicht')).status).toBe(404)
    for (let i = 1; i < MAX_FAILURES; i++) expect((await t.test()).status).toBe(200)
    expect((await t.test()).status).toBe(429)
    expect(doFetch).toHaveBeenCalledTimes(MAX_FAILURES - 1)
  })
})

it('GET /usage: nur 7, 30 und 90 Tage', async () => {
  const t = await start()
  for (const days of [7, 30, 90]) {
    const { status, body } = await t.request('GET', `/api/admin/usage?days=${days}`)
    expect(status).toBe(200)
    expect(body.days).toBe(days)
    expect(body.perDay).toHaveLength(days)
  }
  for (const query of ['', '?days=', '?days=8', '?days=7.0', '?days=constructor']) {
    expect((await t.request('GET', `/api/admin/usage${query}`)).status, query).toBe(400)
  }
})

it('hebt eine Datenbank ohne Admin-Bereich an, Sitzungen und Notebooks bleiben', () => {
  const t = setup()
  const path = join(t.dir, 'alt.db')
  const raw = new DatabaseSync(path)
  raw.exec(`${MIGRATIONS[0]}; ${MIGRATIONS[1]}; PRAGMA user_version = 2;
    INSERT INTO notebook (id, name) VALUES ('n', 'Alt');
    INSERT INTO session VALUES ('s', 99999999999999);`)
  raw.close()
  const store = new Store(path)
  expect(store.notebooks().map((n) => n.id)).toEqual(['n'])
  expect(store.hasSession('s')).toBe(true)
  expect(store.admin.createSession('a', 's', Date.now() + 1000)).toBe(true)
  expect(store.admin.hasSession('a', 's')).toBe(true)
  expect(store.admin.createSession('b', 'fremd', Date.now() + 1000)).toBe(false)
  expect(store.admin.apiKeys()).toEqual([])
  store.close()
})
