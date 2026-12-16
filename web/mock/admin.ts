import { randomUUID } from 'node:crypto'
import { withCosts } from '../../src/admin/usage.ts'
import type {
  AdminSessionView,
  ApiKeysView,
  ApiKeyView,
  KeyProvider,
  KeyTestView,
  TokenCounts,
  UsageDay,
  UsageDays,
  UsageGroup,
  UsagePurpose,
  UsageView,
} from '../../src/shared/admin.ts'

/**
 * Admin-Attrappe. Passwort wie beim Login: `mock`, Passwort `limit` führt zu 429.
 * Wörter im Schlüssel: abgelehnt, limit, timeout, offline, unerwartet bestimmen das Testergebnis,
 * `unlesbar` legt einen nicht entschlüsselbaren an, `ablauf` beendet die Admin-Session.
 * Zustände des Servers: ANCS_MOCK_ADMIN=aus, ANCS_MOCK_MASTER_KEY=aus, ANCS_MOCK_USAGE=leer.
 */
const password = process.env.ANCS_MOCK_PASSWORD ?? 'mock'
const enabled = process.env.ANCS_MOCK_ADMIN !== 'aus'
const storable = process.env.ANCS_MOCK_MASTER_KEY !== 'aus'
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const testResults: [word: string, result: KeyTestView['result']][] = [
  ['abgelehnt', 'abgelehnt'],
  ['limit', 'limit'],
  ['timeout', 'timeout'],
  ['offline', 'nicht_erreichbar'],
  ['unerwartet', 'unerwartet'],
]

interface Result {
  status: number
  body: unknown
}
const ok = (body: AdminSessionView | ApiKeysView | KeyTestView | UsageView, status = 200) => ({
  status,
  body,
})
const fail = (status: number, error: string): Result => ({ status, body: { error } })

export function createAdminMock() {
  const sessions = new Set<string>()
  let keys: (ApiKeyView & { test: KeyTestView['result'] })[] = []

  const keysView = (): ApiKeysView => ({ storable, keys: keys.map(({ test: _, ...key }) => key) })

  return async function handle(
    method: string,
    url: URL,
    token: string,
    input: () => Promise<unknown>,
  ): Promise<Result> {
    const [, , , area, id = '', action] = url.pathname.split('/')
    const route = `${method} /${area}${id && '/:id'}${action ? `/${action}` : ''}`
    const session = () => ok({ enabled, loggedIn: enabled && sessions.has(token) })

    if (route === 'GET /session') return session()
    if (route === 'POST /login') {
      const given = ((await input()) as { password?: string }).password
      if (given === 'limit') return fail(429, 'Zu viele Versuche. Warte einige Minuten.')
      if (!enabled) return fail(403, 'Dieses Konto hat keinen Zugang zum Admin-Bereich.')
      if (given !== password) return fail(403, 'Das Passwort stimmt nicht.')
      sessions.add(token)
      return session()
    }
    if (!sessions.has(token)) return fail(403, 'Nicht als Admin angemeldet.')

    switch (route) {
      case 'POST /logout':
        sessions.delete(token)
        return session()
      case 'GET /keys':
        return ok(keysView())
      case 'POST /keys': {
        const { provider, value } = (await input()) as { provider: KeyProvider; value: string }
        await wait(200)
        if (value.includes('ablauf')) {
          sessions.delete(token)
          return fail(403, 'Nicht als Admin angemeldet.')
        }
        if (!storable) return fail(409, 'Auf dem Server fehlt ANCS_MASTER_KEY.')
        if (!/^\S{16,}$/.test(value)) return fail(400, 'Das sieht nicht nach einem Schlüssel aus.')
        if (keys.some((key) => key.provider === provider))
          return fail(409, 'Für diesen Anbieter gibt es schon einen Schlüssel.')
        keys.push({
          id: randomUUID(),
          provider,
          last4: value.slice(-4),
          createdAt: new Date().toISOString(),
          readable: !value.includes('unlesbar'),
          test: testResults.find(([word]) => value.includes(word))?.[1] ?? 'ok',
        })
        return ok(keysView(), 201)
      }
      case 'DELETE /keys/:id':
        if (!keys.some((key) => key.id === id)) return fail(404, 'Schlüssel nicht gefunden.')
        keys = keys.filter((key) => key.id !== id)
        return ok(keysView())
      case 'POST /keys/:id/test': {
        const key = keys.find((k) => k.id === id)
        if (!key) return fail(404, 'Schlüssel nicht gefunden.')
        if (!key.readable) return fail(409, 'Der Schlüssel lässt sich nicht entschlüsseln.')
        await wait(400)
        return ok({ result: key.test })
      }
      case 'GET /usage': {
        const days = Number(url.searchParams.get('days'))
        if (days !== 7 && days !== 30 && days !== 90)
          return fail(400, 'Der Zeitraum muss 7, 30 oder 90 Tage sein.')
        await wait(150)
        return ok(usage(days))
      }
      default:
        return fail(404, 'Unbekannter Pfad.')
    }
  }
}

/** Mit mehreren Modellen, damit das gestapelte Diagramm etwas zu zeigen hat. */
const sources: {
  provider: string
  model: string
  purpose: UsagePurpose
  /** Tage vor heute, an denen das Modell im Einsatz war. */
  from: number
  to: number
  /** Jeder wievielte Tag. */
  every: number
  perCall: Omit<TokenCounts, 'calls'>
  calls: number
}[] = [
  {
    provider: 'ollama',
    model: 'bge-m3',
    purpose: 'import',
    from: 89,
    to: 0,
    every: 4,
    perCall: { inputTokens: 5200, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    calls: 14,
  },
  {
    provider: 'ollama',
    model: 'bge-m3',
    purpose: 'suche',
    from: 89,
    to: 0,
    every: 1,
    perCall: { inputTokens: 21, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    calls: 18,
  },
  {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    purpose: 'antwort',
    from: 40,
    to: 0,
    every: 1,
    perCall: { inputTokens: 640, outputTokens: 410, cacheReadTokens: 2900, cacheWriteTokens: 380 },
    calls: 9,
  },
  {
    provider: 'anthropic',
    model: 'claude-mock-klein',
    purpose: 'antwort',
    from: 75,
    to: 12,
    every: 2,
    perCall: { inputTokens: 1800, outputTokens: 350, cacheReadTokens: 0, cacheWriteTokens: 0 },
    calls: 12,
  },
  {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    purpose: 'erschliessen',
    from: 20,
    to: 0,
    every: 2,
    perCall: { inputTokens: 3200, outputTokens: 600, cacheReadTokens: 0, cacheWriteTokens: 0 },
    calls: 25,
  },
  {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    purpose: 'abgleichen',
    from: 20,
    to: 0,
    every: 2,
    perCall: { inputTokens: 1400, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0 },
    calls: 40,
  },
]

const add = (sum: TokenCounts, more: TokenCounts) => {
  for (const key of Object.keys(more) as (keyof TokenCounts)[]) sum[key] += more[key]
}
const none = (): TokenCounts => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})
const tokensOf = (counts: TokenCounts) =>
  counts.inputTokens + counts.outputTokens + counts.cacheReadTokens + counts.cacheWriteTokens

function usage(days: UsageDays): UsageView {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date())
  const total = none()
  const groups = new Map<string, UsageGroup>()
  const perDay: UsageDay[] = []
  for (let ago = days - 1; ago >= 0; ago--) {
    const day = new Date(Date.parse(today) - ago * 86_400_000).toISOString().slice(0, 10)
    const models: UsageDay['models'] = []
    const weekend = [0, 6].includes(new Date(day).getUTCDay())
    for (const [index, source] of sources.entries()) {
      const { provider, model, purpose, from, to, every, perCall } = source
      if (process.env.ANCS_MOCK_USAGE === 'leer' || weekend) continue
      if (ago > from || ago < to || ago % every !== 0) continue
      // Schwankt von Tag zu Tag, bleibt aber bei jedem Aufruf gleich.
      const calls = Math.max(
        1,
        Math.round(source.calls * (0.4 + ((ago * 7 + index * 5) % 13) / 10)),
      )
      const counts: TokenCounts = {
        calls,
        inputTokens: perCall.inputTokens * calls + ago,
        outputTokens: perCall.outputTokens * calls,
        cacheReadTokens: perCall.cacheReadTokens * calls,
        cacheWriteTokens: perCall.cacheWriteTokens * calls,
      }
      add(total, counts)
      const key = `${model} ${purpose}`
      const group = groups.get(key) ?? { provider, model, purpose, ...none(), costUsd: null }
      add(group, counts)
      groups.set(key, group)
      const known = models.find((entry) => entry.model === model)
      if (known) known.tokens += tokensOf(counts)
      else models.push({ provider, model, tokens: tokensOf(counts) })
    }
    perDay.push({ day, models })
  }
  return { days, perDay, ...withCosts([...groups.values()], total) }
}
