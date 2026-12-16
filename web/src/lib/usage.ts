import type { CostSum, UsageDay, UsagePurpose } from '../../../src/shared/admin.ts'

/** So viele Modelle bekommen eine eigene Farbe (admin.css), der Rest wird „Andere“. */
export const colorCount = 5

export const purposeLabels: Record<UsagePurpose, string> = {
  import: 'Quellen einlesen',
  suche: 'Suche',
  antwort: 'Antwort',
  erschliessen: 'Aussagen erschließen',
  abgleichen: 'Aussagen abgleichen',
}

const numberFormat = new Intl.NumberFormat('de-DE')
const compactFormat = new Intl.NumberFormat('de-DE', {
  notation: 'compact',
  maximumFractionDigits: 1,
})
export const formatNumber = (value: number): string => numberFormat.format(value)
const usdFormat = new Intl.NumberFormat('de-DE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
/** Kleine Beträge nie als 0,00: Null heißt wirklich kostenlos. */
export const formatUsd = (value: number): string =>
  value > 0 && value < 0.01 ? 'unter 0,01 $' : `${usdFormat.format(value)} $`
/** Fehlt ein Preis, ist die Summe nur eine Untergrenze. */
export const formatCostSum = ({ costUsd, incomplete }: CostSum): string =>
  !incomplete ? formatUsd(costUsd) : costUsd > 0 ? `mindestens ${formatUsd(costUsd)}` : 'unbekannt'

const providerNames: Record<string, string> = {
  ollama: 'Ollama',
  lisapc: 'LisaPC',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
}
export const providerName = (provider: string): string => providerNames[provider] ?? provider

/** Für die Achse: ab einer Million gekürzt. */
export const formatCompact = (value: number): string =>
  value < 1_000_000 ? numberFormat.format(value) : compactFormat.format(value)

// Der Server liefert fertige Kalendertage. UTC, damit die Zeitzone des Browsers sie nicht verschiebt.
const dayFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('de-DE', { ...options, timeZone: 'UTC' })
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`))
}
export const formatDay = dayFormat({ weekday: 'short', day: 'numeric', month: 'short' })
export const formatDayShort = dayFormat({ day: 'numeric', month: 'numeric' })

type ModelRef = { provider: string; model: string }
const keyOf = ({ provider, model }: ModelRef) => JSON.stringify([provider, model])

export type Slots = ReadonlyMap<string, number>

/**
 * Gibt neuen Modellen die nächste freie Farbe, das mit den meisten Tokens zuerst. Bekannte behalten
 * ihre, sonst hieße dieselbe Farbe nach einem Wechsel des Zeitraums etwas anderes.
 */
export function assignSlots(known: Slots, perDay: readonly UsageDay[]): Slots {
  const sums = new Map<string, number>()
  for (const entry of perDay.flatMap((day) => day.models))
    sums.set(keyOf(entry), (sums.get(keyOf(entry)) ?? 0) + entry.tokens)
  const slots = new Map(known)
  for (const [key] of [...sums].sort((a, b) => b[1] - a[1]))
    if (!slots.has(key) && slots.size < colorCount) slots.set(key, slots.size)
  return slots
}

export interface Series {
  slot: number
  label: string
}

export interface ChartData {
  /** Reihenfolge im Stapel von unten nach oben. */
  series: Series[]
  /** `values` in der Reihenfolge von `series`. */
  days: { day: string; values: number[]; total: number }[]
}

export function chartData(perDay: readonly UsageDay[], slots: Slots): ChartData {
  const slotOf = (ref: ModelRef) => slots.get(keyOf(ref)) ?? colorCount
  const refs = new Map(
    perDay
      .flatMap((day) => day.models)
      .filter((entry) => entry.tokens > 0)
      .map((entry) => [keyOf(entry), entry]),
  )
  const labels = new Map<number, string>()
  for (const ref of refs.values()) {
    const twin = [...refs.values()].some(
      (r) => r.model === ref.model && r.provider !== ref.provider,
    )
    const slot = slotOf(ref)
    if (slot === colorCount) labels.set(slot, 'Andere')
    else labels.set(slot, twin ? `${ref.model} (${ref.provider})` : ref.model)
  }
  const series = [...labels]
    .map(([slot, label]) => ({ slot, label }))
    .sort((a, b) => a.slot - b.slot)
  const days = perDay.map(({ day, models }) => {
    const values = series.map(({ slot }) =>
      models.reduce((sum, entry) => (slotOf(entry) === slot ? sum + entry.tokens : sum), 0),
    )
    return { day, values, total: values.reduce((a, b) => a + b, 0) }
  })
  return { series, days }
}

/** 0 und höchstens vier runde, ganzzahlige Teilstriche bis zum Maximum oder knapp darüber. */
export function niceTicks(max: number): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const nice = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((step) => step >= raw)
  const step = Math.max(1, Math.ceil(nice ?? raw))
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step)
}

/** Welche Tage eine Beschriftung bekommen: gleichmäßig vom letzten Tag aus, ohne Überlappung. */
export function labeledDays(count: number, width: number, labelWidth: number): Set<number> {
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / labelWidth))))
  const result = new Set<number>()
  for (let index = count - 1; index >= 0; index -= every) result.add(index)
  return result
}

/** Nächster Tag bei einem Tastendruck, null für Tasten ohne Bedeutung. */
export function dayForKey(key: string, current: number, count: number): number | null {
  const last = count - 1
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(last, current + 1)
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(0, current - 1)
    case 'PageUp':
      return Math.min(last, current + 7)
    case 'PageDown':
      return Math.max(0, current - 7)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
