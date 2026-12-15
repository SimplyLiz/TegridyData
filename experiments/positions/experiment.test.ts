import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { UNITS } from './analyze.ts'
import { CASES } from './cases.ts'
import { runExperiment } from './experiment.ts'
import { type FakeMode, fakeFetch } from './fake-api.ts'

const dryRun = (mode: FakeMode) =>
  runExperiment(
    new Anthropic({ apiKey: 'trocken', authToken: null, fetch: fakeFetch(mode) }),
    () => {},
  )

describe('Versuch 1 im Trockenlauf', () => {
  it.each(UNITS)('erkennt eine API, die in %s zählt', async (unit) => {
    const report = await dryRun(unit)
    expect(report.units).toEqual([unit])
    expect(report.incomplete).toBe(false)
    expect(report.results).toHaveLength(CASES.length)
  })

  it('meldet umgeformten Text, statt eine Einheit zu behaupten', async () => {
    const report = await dryRun('umgeformt')
    expect(report.units).toEqual([])
    const changed = report.results.filter((r) => r.citations.some((c) => !c.verbatim))
    expect(changed.map((r) => r.id)).toContain('kombinierend')
  })

  it.each(['ohne-zitat', 'abgeschnitten'] as const)('gilt als unvollständig: %s', async (mode) => {
    expect((await dryRun(mode)).incomplete).toBe(true)
  })
})
