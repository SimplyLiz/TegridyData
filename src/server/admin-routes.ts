import { createHmac, randomBytes } from 'node:crypto'
import type { HttpBindings } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import type { ApiKeys } from '../admin/keys.ts'
import { usageView } from '../admin/usage.ts'
import type {
  AdminSessionView,
  ApiKeysView,
  KeyTestView,
  UsageDays,
  UsageView,
} from '../shared/admin.ts'
import type { AdminStore } from '../store/admin.ts'
import { fail, readJson } from './http.ts'
import { LoginLimit } from './login-limit.ts'
import { passwordCheck } from './password.ts'

const COOKIE = 'everlast_admin'
const SESSION_SECONDS = 60 * 60

export interface AdminDeps {
  /** null: EVERLAST_ADMIN_PASSWORD_HASH fehlt, der Bereich ist aus. */
  passwordHash: string | null
  keys: ApiKeys
}

type Env = { Bindings: HttpBindings }

export interface AdminRouteDeps extends AdminDeps {
  store: AdminStore
  secureCookie: boolean
  /** Hash der normalen Session, die `app.ts` schon geprüft hat. */
  sessionHash: (c: Context<Env>) => string
  clientAddress: (c: Context<Env>) => string
}

const loginBody = z.object({ password: z.string().min(1).max(1024) })
const keyBody = z.object({ provider: z.enum(['anthropic', 'openai']), value: z.string() })
const USAGE_DAYS = new Map<string | undefined, UsageDays>([
  ['7', 7],
  ['30', 30],
  ['90', 90],
])

/** Alles unter /api/admin. Herkunft, Größe und normale Session prüft `app.ts` davor. */
export function adminRoutes(deps: AdminRouteDeps): Hono<Env> {
  const { store, keys, passwordHash, sessionHash, clientAddress } = deps
  const checkPassword = passwordHash ? passwordCheck(passwordHash) : null
  const loginLimit = new LoginLimit()
  const testLimit = new LoginLimit()
  const cookie = { path: '/api/admin', secure: deps.secureCookie }
  const app = new Hono<Env>()

  // Mit dem Admin-Hash als Schlüssel: Ein neues Admin-Passwort beendet alle Admin-Sitzungen.
  const tokenHash = (token: string, hash: string) =>
    createHmac('sha256', hash).update(token).digest('hex')
  const sessionView = (c: Context<Env>): AdminSessionView => {
    const token = getCookie(c, COOKIE)
    return {
      enabled: passwordHash !== null,
      loggedIn:
        passwordHash !== null &&
        token !== undefined &&
        store.hasSession(tokenHash(token, passwordHash), sessionHash(c)),
    }
  }
  const tooMany = (c: Context<Env>, wait: number, message: string) => {
    c.header('Retry-After', String(wait))
    return fail(c, 429, message)
  }

  app.get('/session', (c) => c.json<AdminSessionView>(sessionView(c)))

  app.post('/login', async (c) => {
    const { password } = await readJson(c, loginBody)
    if (!checkPassword || !passwordHash) {
      return fail(c, 403, 'Der Admin-Bereich ist auf diesem Server abgeschaltet.')
    }
    const address = clientAddress(c)
    const wait = loginLimit.attempt(address)
    if (wait > 0) {
      return tooMany(c, wait, 'Zu viele Fehlversuche. Bitte später erneut versuchen.')
    }
    if (!(await checkPassword(password))) return fail(c, 403, 'Das Passwort ist falsch.')
    loginLimit.success(address)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = Date.now() + SESSION_SECONDS * 1000
    // Die normale Session kann während der Prüfung geendet haben.
    if (!store.createSession(tokenHash(token, passwordHash), sessionHash(c), expiresAt)) {
      return fail(c, 401, 'Bitte anmelden.')
    }
    setCookie(c, COOKIE, token, {
      ...cookie,
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: SESSION_SECONDS,
    })
    return c.json<AdminSessionView>({ enabled: true, loggedIn: true })
  })

  app.post('/logout', (c) => {
    store.deleteSession(sessionHash(c))
    deleteCookie(c, COOKIE, cookie)
    return c.json<AdminSessionView>({ enabled: passwordHash !== null, loggedIn: false })
  })

  // --- Ab hier nur mit Admin-Session ---

  app.use(async (c, next) => {
    if (!sessionView(c).loggedIn) return fail(c, 403, 'Bitte als Admin anmelden.')
    return next()
  })

  app.get('/keys', (c) => c.json<ApiKeysView>(keys.view()))

  app.post('/keys', async (c) => {
    const { provider, value } = await readJson(c, keyBody)
    const result = keys.add(provider, value)
    if (result.ok) return c.json<ApiKeysView>(keys.view(), 201)
    switch (result.reason) {
      case 'ungueltig':
        return fail(c, 400, result.message)
      case 'vorhanden':
        return fail(c, 409, 'Für diesen Anbieter gibt es schon einen Schlüssel. Erst löschen.')
      case 'kein_hauptschluessel':
        return fail(c, 409, 'Auf dem Server fehlt EVERLAST_MASTER_KEY.')
    }
  })

  app.delete('/keys/:id', (c) => {
    if (!keys.delete(c.req.param('id'))) return fail(c, 404, 'Diesen Schlüssel gibt es nicht.')
    return c.json<ApiKeysView>(keys.view())
  })

  app.post('/keys/:id/test', async (c) => {
    const wait = testLimit.attempt(clientAddress(c))
    if (wait > 0) return tooMany(c, wait, 'Zu viele Tests. Bitte später erneut versuchen.')
    const result = await keys.test(c.req.param('id'))
    if (result === 'fehlt') return fail(c, 404, 'Diesen Schlüssel gibt es nicht.')
    if (result === 'nicht_lesbar') {
      return fail(c, 409, 'Der Schlüssel ist mit dem jetzigen Hauptschlüssel nicht lesbar.')
    }
    return c.json<KeyTestView>({ result })
  })

  app.get('/usage', (c) => {
    const days = USAGE_DAYS.get(c.req.query('days'))
    if (!days) return fail(c, 400, 'Möglich sind 7, 30 oder 90 Tage.')
    return c.json<UsageView>(usageView(store, days))
  })

  return app
}
