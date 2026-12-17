import { describe, expect, it } from 'vitest'
import { ExtractError } from './extract.ts'
import { isolated } from './isolated.ts'
import { pdfExtractor } from './pdf.ts'
import { buildPdf } from './pdf-fixture.ts'

const FIXTURE = new URL('./isolated-fixture.ts', import.meta.url)
const none = new Uint8Array()
const failure = (name: string, options = {}) =>
  isolated(pdfExtractor, FIXTURE, name, options)
    .extract(none)
    .then(
      () => expect.unreachable(),
      (error: unknown) => error as Error,
    )

describe('isolated', () => {
  it('liefert dasselbe wie der direkte Aufruf und lässt die Eingabe heil', async () => {
    const bytes = buildPdf([{ content: 'BT /F1 12 Tf 50 700 Td (Hallo) Tj ET\n' }])
    const copy = bytes.slice()
    const inThread = isolated(pdfExtractor, new URL('./pdf.ts', import.meta.url), 'pdfExtractor')
    expect(inThread.parser).toBe(pdfExtractor.parser)
    expect(await inThread.extract(bytes)).toEqual(await pdfExtractor.extract(copy))
    expect(bytes).toEqual(copy)
  })

  it('beendet eine Endlosschleife, während der Server weiterläuft', async () => {
    let ticks = 0
    const ticker = setInterval(() => ticks++, 10)
    const error = await failure('endless', { timeoutMs: 600 })
    clearInterval(ticker)
    expect(error).toBeInstanceOf(ExtractError)
    expect(error.message).toContain('zu lange')
    expect(ticks).toBeGreaterThan(10)
  })

  it('begrenzt den Speicher', async () => {
    const error = await failure('hungry', { maxHeapMb: 64 })
    expect(error).toBeInstanceOf(ExtractError)
    expect(error.message).toContain('Speicher')
  }, 20_000)

  it('begrenzt auch Speicher außerhalb des Heaps', async () => {
    const error = await failure('hungryBuffers', { maxRssMb: 256 })
    expect(error).toBeInstanceOf(ExtractError)
    expect(error.message).toContain('Speicher')
  }, 20_000)

  it('meldet ein Ende von außen nicht als zu viel Speicher, sondern zum Wiederholen', async () => {
    const error = await failure('killedFromOutside')
    expect(error).not.toBeInstanceOf(ExtractError)
    expect(error.message).toContain('SIGKILL')
  })

  it('liest serverweit nur eine Datei gleichzeitig', async () => {
    const slow = isolated(pdfExtractor, FIXTURE, 'slow')
    const spans = await Promise.all([slow.extract(none), slow.extract(none)])
    const [first, second] = spans.map(({ text }) => text.split('-').map(Number))
    expect(second?.[0]).toBeGreaterThanOrEqual(first?.[1] as number)
  })

  it('unterscheidet Meldungen für Menschen von Interna', async () => {
    const refused = await failure('refusing')
    expect(refused).toBeInstanceOf(ExtractError)
    expect(refused.message).toBe('Für Menschen')
    const crashed = await failure('crashing')
    expect(crashed).not.toBeInstanceOf(ExtractError)
    expect(crashed.message).toContain('Interna')
  })
})
