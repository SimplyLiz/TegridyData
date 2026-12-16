/** Die Grenze je Konto auf dem ganzen Weg: Frage oder Dokument, Konto, Kostenbremse. Nichts geht ins Netz. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test } from 'vitest'
import { claudeAnswerModel } from '../answer/claude.ts'
import { fakeClaude } from '../model/claude-fixture.ts'
import { claudeStructuredModel } from '../model/claude-structured.ts'
import { NO_TOKENS } from '../model/structured.ts'
import { setup } from '../server/test-setup.ts'
import type { AnswerStreamEvent } from '../shared/api.ts'
import { forAccount } from './account.ts'
import { ACCOUNT_LIMIT_USD, AccountLimitError, Budget, BudgetError, USE_CASES } from './budget.ts'

// 10.000 Tokens Ausgabe von Sonnet kosten 0,10 $.
const call = {
  useCase: 'antworten',
  purpose: 'antwort',
  model: 'claude-sonnet-5-5',
  worst: { ...NO_TOKENS, outputTokens: 10_000 },
  attempts: 1,
} as const

function open(accountLimitUsd: number, path = ':memory:') {
  const budget = new Budget({ path, run: 'test', limitUsd: 100, accountLimitUsd })
  onTestFinished(() => budget.close())
  for (const useCase of USE_CASES) budget.release(useCase, 100)
  return budget
}

test('je Konto sind es fünf Dollar', () => expect(ACCOUNT_LIMIT_USD).toBe(5))

test('ein Konto am Limit hält die anderen nicht auf, ohne Konto geht nichts hinaus', () => {
  const budget = open(0.15)
  forAccount('a', () => {
    budget.reserve(call)
    expect(() => budget.reserve(call)).toThrow(AccountLimitError)
  })
  forAccount('b', () => budget.reserve(call))
  expect(budget.accountSpentUsd('a')).toBeCloseTo(0.1)
  expect(budget.accountSpentUsd('b')).toBeCloseTo(0.1)
  expect(() => budget.reserve(call)).toThrow(BudgetError)
  expect(() => forAccount(null, () => budget.reserve(call))).toThrow(BudgetError)
  expect(budget.calls()).toHaveLength(2)
})

test('übernimmt eine Datei von vor den Grenzen je Konto', () => {
  const dir = mkdtempSync(join(tmpdir(), 'budget-'))
  onTestFinished(() => rmSync(dir, { recursive: true }))
  const path = join(dir, 'b.db')
  const before = new Budget({ path, run: 'alt' })
  before.release('antworten', 1)
  before.reserve(call)
  before.close()
  const old = new DatabaseSync(path)
  old.exec('ALTER TABLE call DROP COLUMN account')
  old.close()
  const budget = open(0.15, path)
  expect(budget.spentUsd()).toBeCloseTo(0.1)
  forAccount('a', () => budget.reserve(call))
  expect(budget.accountSpentUsd('a')).toBeCloseTo(0.1)
})

const claude = (budget: Budget, api: ReturnType<typeof fakeClaude>) => ({
  model: 'claude-haiku-5-5' as const,
  apiKey: () => 'k',
  budget,
  fetch: api.fetch,
})

async function ask(t: ReturnType<typeof setup>) {
  const events: AnswerStreamEvent[] = []
  await t.answers.ask(t.chat, 'Wie viele Tage Urlaub?', new AbortController().signal, async (e) => {
    events.push(e)
  })
  return JSON.stringify(events.at(-1))
}

test('eine Frage zählt für das Konto des Notebooks und endet am Limit mit klarer Meldung', async () => {
  const api = fakeClaude({ text: ['30 Tage.'] })
  const budget = open(5)
  const t = setup({ model: claudeAnswerModel({ ...claude(budget, api), useCase: 'antworten' }) })
  await t.importText('Urlaub.txt', 'Es gibt 30 Tage Urlaub.')
  await ask(t)
  expect(api.bodies).toHaveLength(1)
  expect(budget.accountSpentUsd(t.user.id)).toBeGreaterThan(0)
  expect(budget.accountSpentUsd(t.user.id)).toBe(budget.spentUsd())

  const none = fakeClaude()
  const full = setup({
    model: claudeAnswerModel({ ...claude(open(0.000001), none), useCase: 'antworten' }),
  })
  await full.importText('Urlaub.txt', 'Es gibt 30 Tage Urlaub.')
  expect(await ask(full)).toContain('Das Kostenlimit deines Kontos ist erreicht.')
  expect(none.bodies).toEqual([])
})

test('die Auswertung eines Dokuments zählt für das Konto und endet am Limit', async () => {
  const run = async (budget: Budget, api: ReturnType<typeof fakeClaude>) => {
    const t = setup({
      knowledgeModel: claudeStructuredModel({ ...claude(budget, api), useCase: 'wissen' }),
    })
    const versionId = await t.importText('Urlaub.txt', 'Es gibt 30 Tage Urlaub.')
    await t.knowledge?.idle()
    return { t, error: t.store.claims.latestRun(versionId)?.error }
  }
  const budget = open(5)
  const { t } = await run(budget, fakeClaude({ text: ['{}'] }, { text: ['{}'] }))
  expect(budget.accountSpentUsd(t.user.id)).toBeGreaterThan(0)
  expect(budget.accountSpentUsd(t.user.id)).toBe(budget.spentUsd())

  const none = fakeClaude()
  const full = await run(open(0.000001), none)
  expect(full.error).toBe('Das Kostenlimit deines Kontos ist erreicht.')
  expect(none.bodies).toEqual([])
})
