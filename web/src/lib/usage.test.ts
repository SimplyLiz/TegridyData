import { describe, expect, it } from 'vitest'
import type { UsageDay } from '../../../src/shared/admin.ts'
import {
  assignSlots,
  chartData,
  colorCount,
  dayForKey,
  formatCostSum,
  formatDay,
  formatDayShort,
  formatUsd,
  labeledDays,
  niceTicks,
} from './usage.ts'

const day = (date: string, tokens: Record<string, number>): UsageDay => ({
  day: date,
  models: Object.entries(tokens).map(([model, count]) => ({ provider: 'p', model, tokens: count })),
})

describe('niceTicks', () => {
  it('deckt das Maximum mit runden Schritten ab', () => {
    expect(niceTicks(0)).toEqual([0, 1])
    expect(niceTicks(100)).toEqual([0, 25, 50, 75, 100])
    expect(niceTicks(1234)).toEqual([0, 500, 1000, 1500])
  })
  it('teilt kleine Zahlen nicht in Bruchteile', () => {
    expect(niceTicks(1)).toEqual([0, 1])
    expect(niceTicks(9)).toEqual([0, 3, 6, 9])
  })
})

describe('Farben', () => {
  it('behält bekannte Farben beim Wechsel des Zeitraums', () => {
    const first = assignSlots(new Map(), [day('2026-12-01', { a: 1, b: 5 })])
    expect([...first.values()]).toEqual([0, 1])
    const days = [day('2026-12-01', { c: 100, a: 50, b: 1 })]
    const { series } = chartData(days, assignSlots(first, days))
    expect(series.map((s) => s.label)).toEqual(['b', 'a', 'c'])
  })
  it('fasst Modelle ohne eigene Farbe als „Andere“ zusammen', () => {
    const days = [day('2026-12-01', { a: 70, b: 60, c: 50, d: 40, e: 30, f: 20, g: 10 })]
    const data = chartData(days, assignSlots(new Map(), days))
    expect(data.series.at(-1)).toEqual({ slot: colorCount, label: 'Andere' })
    expect(data.days[0]).toEqual({
      day: '2026-12-01',
      values: [70, 60, 50, 40, 30, 30],
      total: 280,
    })
  })
})

describe('chartData', () => {
  it('behält Tage ohne Verbrauch', () => {
    const days = [day('2026-12-01', {}), day('2026-12-02', { a: 3 })]
    expect(chartData(days, assignSlots(new Map(), days)).days.map((d) => d.total)).toEqual([0, 3])
  })
  it('nennt den Anbieter, wenn zwei dasselbe Modell haben', () => {
    const days: UsageDay[] = [
      {
        day: '2026-12-01',
        models: [
          { provider: 'x', model: 'm', tokens: 2 },
          { provider: 'y', model: 'm', tokens: 1 },
        ],
      },
    ]
    const { series } = chartData(days, assignSlots(new Map(), days))
    expect(series.map((s) => s.label)).toEqual(['m (x)', 'm (y)'])
  })
})

it('zeigt den Kalendertag des Servers in jeder Zeitzone', () => {
  expect(formatDay('2026-12-03')).toContain('3. Dez')
  expect(formatDayShort('2026-12-03')).toBe('3.12.')
})

it('beschriftet immer den letzten Tag', () => {
  expect([...labeledDays(7, 700, 50)]).toHaveLength(7)
  expect([...labeledDays(30, 250, 50)]).toEqual([29, 23, 17, 11, 5])
})

it('bewegt die Auswahl mit den Pfeiltasten innerhalb der Tage', () => {
  expect(dayForKey('ArrowLeft', 0, 7)).toBe(0)
  expect(dayForKey('ArrowRight', 6, 7)).toBe(6)
  expect(dayForKey('PageDown', 20, 30)).toBe(13)
  expect(dayForKey('Home', 4, 7)).toBe(0)
  expect(dayForKey('Tab', 4, 7)).toBeNull()
})

it('zeigt kleine Beträge nie als 0 und Summen mit fehlendem Preis als Untergrenze', () => {
  expect([0, 0.0004, 0.01, 1234.5].map(formatUsd)).toEqual([
    '0,00 $',
    'unter 0,01 $',
    '0,01 $',
    '1.234,50 $',
  ])
  expect(formatCostSum({ costUsd: 2, incomplete: false })).toBe('2,00 $')
  expect(formatCostSum({ costUsd: 2, incomplete: true })).toBe('mindestens 2,00 $')
  expect(formatCostSum({ costUsd: 0, incomplete: true })).toBe('unbekannt')
})
