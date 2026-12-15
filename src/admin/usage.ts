import type { Log } from '../log.ts'
import type {
  TokenCounts,
  UsageDay,
  UsageDays,
  UsageGroup,
  UsageProvider,
  UsagePurpose,
  UsageView,
} from '../shared/admin.ts'
import type { AdminStore } from '../store/admin.ts'
import { costUsd, isLocal } from './prices.ts'

/** Ein Aufruf mit den Zahlen des Anbieters. Tokenarten, die er nicht kennt, zählen 0. */
export interface UsageEvent {
  purpose: UsagePurpose
  provider: string
  model: string
  inputTokens: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

/** Wirft nie: Aufzeichnen darf keine Anfrage stören. */
export type UsageRecorder = (event: UsageEvent) => void

export function usageRecorder(store: AdminStore, log: Log): UsageRecorder {
  return (event) => {
    try {
      store.addUsage(Date.now(), {
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        ...event,
      })
    } catch (error) {
      log('Tokens nicht aufgezeichnet', error)
    }
  }
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
// Das schwedische Format ist YYYY-MM-DD.
const viennaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' })

/** Mitternacht in Wien. Umgestellt wird erst um 1 Uhr UTC, sie ist also immer eindeutig. */
function startOfDay(day: string): number {
  const utc = Date.parse(day)
  const summer = utc - 2 * HOUR_MS
  return viennaDate.format(summer) === day ? summer : utc - HOUR_MS
}

function addDays(day: string, count: number): string {
  return new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10)
}

const tokens = (c: TokenCounts) =>
  c.inputTokens + c.outputTokens + c.cacheReadTokens + c.cacheWriteTokens

const noTokens = (): TokenCounts => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

function add(sum: TokenCounts, c: TokenCounts): void {
  sum.calls += c.calls
  sum.inputTokens += c.inputTokens
  sum.outputTokens += c.outputTokens
  sum.cacheReadTokens += c.cacheReadTokens
  sum.cacheWriteTokens += c.cacheWriteTokens
}

export function usageView(store: AdminStore, days: UsageDays, now = Date.now()): UsageView {
  const today = viennaDate.format(now)
  const total = noTokens()
  const groups = new Map<string, UsageGroup>()
  const perDay: UsageDay[] = []
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i)
    const models = new Map<string, UsageDay['models'][number]>()
    for (const row of store.usageBetween(startOfDay(day), startOfDay(addDays(day, 1)))) {
      const { provider, model, purpose } = row
      add(total, row)
      const groupKey = JSON.stringify([provider, model, purpose])
      const group = groups.get(groupKey) ?? {
        provider,
        model,
        purpose,
        ...noTokens(),
        costUsd: null,
      }
      add(group, row)
      groups.set(groupKey, group)
      const modelKey = JSON.stringify([provider, model])
      const entry = models.get(modelKey) ?? { provider, model, tokens: 0 }
      entry.tokens += tokens(row)
      models.set(modelKey, entry)
    }
    perDay.push({ day, models: [...models.values()].sort((a, b) => b.tokens - a.tokens) })
  }
  return { days, perDay, ...withCosts([...groups.values()], total) }
}

/** Rechnet Kosten aus und fasst nach Anbieter zusammen. */
export function withCosts(
  counted: UsageGroup[],
  counts: TokenCounts,
): Pick<UsageView, 'total' | 'providers' | 'groups'> {
  const total = { ...counts, costUsd: 0, incomplete: false }
  const providers = new Map<string, UsageProvider>()
  const groups = counted.map((g) => ({ ...g, costUsd: costUsd(g.provider, g.model, g) }))
  for (const group of groups) {
    const { provider } = group
    const sum = providers.get(provider) ?? {
      provider,
      local: isLocal(provider),
      ...noTokens(),
      costUsd: 0,
      incomplete: false,
    }
    providers.set(provider, sum)
    add(sum, group)
    for (const target of [sum, total]) {
      target.costUsd += group.costUsd ?? 0
      target.incomplete ||= group.costUsd === null
    }
  }
  return {
    total,
    providers: [...providers.values()].sort(
      (a, b) => b.costUsd - a.costUsd || tokens(b) - tokens(a),
    ),
    groups: groups.sort((a, b) => tokens(b) - tokens(a)),
  }
}
