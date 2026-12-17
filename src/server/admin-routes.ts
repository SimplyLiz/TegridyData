import { createHash, randomBytes } from 'node:crypto'
import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import type { ApiKeys } from '../admin/keys.ts'
import type { ModelSettings } from '../admin/models.ts'
import { usageView } from '../admin/usage.ts'
import type {
  AdminSessionView,
  ApiKeysView,
  KeyTestView,
  ModelsSavedView,
  ModelsView,
  UsageDays,
  UsageView,
} from '../shared/admin.ts'
import type { AdminStore } from '../store/admin.ts'
import type { Env } from './app.ts'
import { fail, readJson } from './http.ts'
import { LoginLimit, LoginLimits } from './login-limit.ts'
import { passwordCheck } from './password.ts'

const COOKIE = 'ancs_admin'
const SESSION_SECONDS = 60 * 60

export interface AdminDeps {
  keys: ApiKeys
  models: ModelSettings
}

export interface AdminRouteDeps extends AdminDeps {
  store: AdminStore
  secureCookie: boolean
  /** Hash der normalen Session, die `app.ts` schon geprüft hat. */
  sessionHash: (c: Context<Env>) => string
  clientAddress: (c: Context<Env>) => string
}

const loginBody = z.object({ password: z.string().min(1).max(1024) })
const keyBody = z.object({ provider: z.enum(['anthropic', 'openai']), value: z.string() })
const modelValue = z.string().max(100).nullable().optional()
const modelsBody = z.strictObject({
  answerModel: modelValue,
  knowledgeModel: modelValue,
  embeddings: modelValue,
})
const USAGE_DAYS = new Map<string | undefined, UsageDays>([
  ['7', 7],
  ['30', 30],
  ['90', 90],
])

/** Alles unter /api/admin. Herkunft, Größe und normale Session prüft `app.ts` davor. */
export function adminRoutes(deps: AdminRouteDeps): Hono<Env> {
  const { store, keys, models, sessionHash, clientAddress } = deps
  const loginLimit = new LoginLimits()
  const testLimit = new LoginLimit()
  const cookie = { path: '/api/admin', secure: deps.secureCookie }
  const app = new Hono<Env>()

  const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
  const sessionView = (c: Context<Env>): AdminSessionView => {
    const token = getCookie(c, COOKIE)
    return {
      enabled: c.get('user').admin,
      loggedIn:
        c.get('user').admin &&
        token !== undefined &&
        store.hasSession(tokenHash(token), sessionHash(c)),
    }
  }
  const tooMany = (c: Context<Env>, wait: number, message: string) => {
    c.header('Retry-After', String(wait))
    return fail(c, 429, message)
  }

  app.get('/session', (c) => c.json<AdminSessionView>(sessionView(c)))

  /** Das eigene Passwort noch einmal: Eine offen gelassene Sitzung gibt keine Schlüssel frei. */
  app.post('/login', async (c) => {
    const { password } = await readJson(c, loginBody)
    const user = c.get('user')
    if (!user.admin) return fail(c, 403, 'Dieses Konto hat keinen Zugang zum Admin-Bereich.')
    const address = clientAddress(c)
    const wait = loginLimit.attempt(address, user.id)
    if (wait > 0) {
      return tooMany(c, wait, 'Zu viele Fehlversuche. Bitte später erneut versuchen.')
    }
    if (!(await passwordCheck(user.passwordHash)(password)))
      return fail(c, 403, 'Das Passwort ist falsch.')
    loginLimit.success(address, user.id)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = Date.now() + SESSION_SECONDS * 1000
    // Die normale Session kann während der Prüfung geendet haben.
    if (!store.createSession(tokenHash(token), sessionHash(c), expiresAt)) {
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
    return c.json<AdminSessionView>({ enabled: c.get('user').admin, loggedIn: false })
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
        return fail(c, 409, 'Auf dem Server fehlt ANCS_MASTER_KEY.')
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

  app.get('/models', (c) => c.json<ModelsView>(models.view()))

  /** Speichert für den nächsten Start; mit ANCS_RESTART_ON_SETTINGS=1 beendet sich der Server danach. */
  app.put('/models', async (c) => {
    const input = await readJson(c, modelsBody)
    const result = models.save(input)
    if (!result.ok) return fail(c, result.reason === 'ungueltig' ? 400 : 409, result.message)
    return c.json<ModelsSavedView>(result.view)
  })

  app.get('/usage', (c) => {
    const days = USAGE_DAYS.get(c.req.query('days'))
    if (!days) return fail(c, 400, 'Möglich sind 7, 30 oder 90 Tage.')
    return c.json<UsageView>(usageView(store, days))
  })

  return app
}
