import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { NO_TOKENS } from '../model/structured.ts'
import { Budget, BudgetError, LIMIT_USD } from './budget.ts'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'budget-'))
})
afterEach(() => rmSync(dir, { recursive: true }))

const open = (run = 'a', limitUsd?: number) =>
  new Budget({ path: join(dir, 'neu', 'b.db'), run, ...(limitUsd && { limitUsd }) })
// 10.000 Tokens Ausgabe von Sonnet kosten 0,10 $.
const call = {
  useCase: 'antworten',
  purpose: 'antwort',
  model: 'claude-sonnet-5-5',
  worst: { ...NO_TOKENS, outputTokens: 10_000 },
  attempts: 3,
} as const

test('das Limit beträgt fünfzehn Dollar, drei Konten zu je fünf', () => expect(LIMIT_USD).toBe(15))

test('ohne Freigabe geht nichts hinaus', () => {
  const budget = open()
  expect(() => budget.reserve(call)).toThrow(/„antworten“ sind 0.0000 \$ freigegeben/)
  budget.release('wissen', 1)
  expect(() => budget.reserve(call)).toThrow(BudgetError)
  expect(budget.calls()).toEqual([])
})

test('eine Freigabe gilt für ihren Usecase, bis sie verbraucht, ersetzt oder zurückgenommen ist', () => {
  const budget = open('a', 1)
  budget.release('antworten', 0.35)
  budget.reserve(call)
  expect(budget.released('antworten')).toMatchObject({ usd: 0.35, spentUsd: expect.closeTo(0.3) })
  expect(() => budget.reserve(call)).toThrow(BudgetError)
  budget.release('antworten', 0.35)
  budget.reserve(call)
  budget.release('antworten', 0)
  expect(() => budget.reserve({ ...call, attempts: 1 })).toThrow(BudgetError)
  // Das Gesamtlimit gilt trotz Freigabe.
  budget.release('antworten', 1)
  budget.reserve(call)
  expect(() => budget.reserve(call)).toThrow(/Kostenlimit/)
  expect(() => budget.release('wissen', 1.5)).toThrow(BudgetError)
})

test('reserviert alle Versuche und ersetzt sie durch die Kosten', () => {
  const budget = open()
  budget.release('antworten', budget.limitUsd)
  const reservation = budget.reserve(call)
  expect(budget.spentUsd()).toBeCloseTo(0.3)
  const usage = { ...NO_TOKENS, calls: 1, outputTokens: 1000 }
  reservation.settle({ usage, unanswered: 1, ok: true })
  // Der Versuch ohne Antwort zählt voll.
  expect(budget.spentUsd()).toBeCloseTo(0.11)
  expect(budget.calls()).toMatchObject([{ status: 'fertig', outputTokens: 1000 }])
})

test('lehnt ab, was nicht mehr passt, und trägt es nicht ein', () => {
  const budget = open('a', 0.5)
  budget.release('antworten', budget.limitUsd)
  budget.reserve(call)
  expect(() => budget.reserve(call)).toThrow(BudgetError)
  expect(budget.calls()).toHaveLength(1)
  expect(budget.spentUsd()).toBeCloseTo(0.3)
})

test('zählt über Prozesse, Neustarts und Abstürze hinweg', () => {
  const first = open('a', 0.5)
  first.release('antworten', 0.5)
  first.reserve(call)
  // Ohne `settle` beendet, wie bei einem Absturz.
  first.close()
  const second = open('b', 0.5)
  expect(second.spentUsd()).toBeCloseTo(0.3)
  expect(() => second.reserve(call)).toThrow(BudgetError)
  expect(second.runs()).toMatchObject([{ run: 'a', calls: 1 }])
})

test('ohne hinterlegten Preis geht nichts hinaus', () => {
  const budget = open()
  budget.release('antworten', budget.limitUsd)
  expect(() => budget.reserve({ ...call, model: 'claude-neu' })).toThrow(/kein Preis/)
  expect(budget.calls()).toEqual([])
})
