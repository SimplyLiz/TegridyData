import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { AnswerView } from '../src/shared/api.ts'
import type { ConflictView } from '../src/shared/knowledge.ts'
import { actualStatus, conflictChecks, type DocumentIndex, hasFact, locate } from './checks.ts'
import { type Entry, Recorder } from './report.ts'

it('findet Beträge trotz Markdown, aber nicht als Teil einer anderen Zahl', () => {
  expect(hasFact('Es gelten **54** €.', '54 €')).toBe(true)
  expect(hasFact('Es gelten 54 €.', '54 €')).toBe(true)
  expect(hasFact('Es gelten 154 €.', '54 €')).toBe(false)
  expect(hasFact('Es gelten 1.054 €.', '54 €')).toBe(false)
  expect(hasFact('Zusammen 740.', '740')).toBe(true)
  expect(hasFact('Zusammen 740.000.', '740')).toBe(false)
})

it('findet das Zitat über Zeilenumbrüche hinweg', () => {
  const text = 'Preis:\n 54  Euro\nnetto.'
  const place = locate(text, '54 Euro netto')
  expect(place && text.slice(place.start, place.end)).toBe('54  Euro\nnetto')
  expect(locate(text, '62 Euro')).toBeNull()
})

it('unterscheidet beantwortet, nicht in den Quellen und unvollständig', () => {
  const answer = (text: string, cited: boolean, status = 'fertig') =>
    ({
      status,
      error: 'Zeit um',
      searchStatus: 'ok',
      segments: [{ text, citations: cited ? [{}] : [], invalidCitation: false }],
    }) as unknown as AnswerView
  expect(actualStatus(answer('Es sind 740.', true))).toBe('answered')
  expect(actualStatus(answer('Es sind 740.', false))).toBe('answered without evidence')
  expect(actualStatus(answer('Dazu steht nichts in den Passagen.', false))).toBe('not in sources')
  expect(actualStatus(answer('', false, 'unvollstaendig'))).toBe('incomplete: Zeit um')
})

const index: DocumentIndex = { selected: [], ofVersion: (id) => id, ofText: (id) => id ?? '' }
function conflict(a: string, b: string, status: ConflictView['status']): ConflictView {
  const claim = (versionId: string) => ({
    id: versionId,
    subject: 'Tarif',
    attribute: 'Preis',
    value: '54',
    unit: 'Euro',
    place: { versionId, page: 1, quoted: `Wortlaut ${versionId}` },
  })
  const claims = [claim(a), claim(b)]
  return { claims, status, evidence: [], question: null } as unknown as ConflictView
}

it('meldet fehlende Konflikte und jeden weiteren mit beiden Zitaten', () => {
  const expected = [{ documents: ['03', '04'] as [string, string], status: 'offen' as const }]
  const passes = (...conflicts: ConflictView[]) =>
    conflictChecks(conflicts, expected, index).map(({ pass }) => pass)
  expect(passes(conflict('04', '03', 'offen'))).toEqual([true, true])
  expect(passes(conflict('03', '04', 'aufgelöst'))).toEqual([false, true])
  expect(passes()).toEqual([false, true])
  const found = [conflict('03', '04', 'offen'), conflict('02', '04', 'zu klären')]
  const further = conflictChecks(found, expected, index)[1]
  expect(further?.pass).toBe(false)
  expect(further?.details?.[0]).toMatch(/Wortlaut 02.*Wortlaut 04/)
})

it('ein optionaler Konflikt darf fehlen und zählt nicht als weiterer', () => {
  const expected = [
    { documents: ['03', '08'] as [string, string], status: 'aufgelöst' as const, optional: true },
  ]
  const passes = (...conflicts: ConflictView[]) =>
    conflictChecks(conflicts, expected, index).map(({ pass }) => pass)
  expect(passes()).toEqual([true, true])
  expect(passes(conflict('03', '08', 'aufgelöst'))).toEqual([true, true])
  expect(passes(conflict('03', '08', 'offen'))).toEqual([false, true])
  expect(passes(conflict('03', '08', 'aufgelöst'), conflict('08', '03', 'aufgelöst'))).toEqual([
    true,
    false,
  ])
})

it('führt einen abgebrochenen Bericht fort und schreibt kein Passwort', () => {
  const dir = mkdtempSync(join(tmpdir(), 'novara-'))
  try {
    const entry = (step: string, pass: boolean): Entry => ({
      type: 'entry',
      at: '',
      step,
      title: 'Titel',
      seconds: 1,
      checks: [{ name: 'Prüfung', expected: 'a', actual: 'geheim', pass }],
      notes: [],
      screenshots: [],
    })
    const open = () =>
      new Recorder(dir, ['eins', 'zwei'], (text) => text.replaceAll('geheim', '***'))
    open().add(entry('eins', false))
    const next = open()
    expect(next.deviations).toBe(1)
    next.add(entry('zwei', false))
    next.add(entry('eins', true))
    expect(next.deviations).toBe(1)
    const report = readFileSync(join(dir, 'report.md'), 'utf8')
    expect(report).toContain('**1 of 2 checks passed, 1 deviations.**')
    expect(report).not.toContain('geheim')
    expect(readFileSync(join(dir, 'raw.jsonl'), 'utf8').trim().split('\n')).toHaveLength(3)
  } finally {
    rmSync(dir, { recursive: true })
  }
})
