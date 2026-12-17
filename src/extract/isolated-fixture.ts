/** Extractors mit Fehlverhalten, nur für isolated.test.ts. */
import { ExtractError, type Extractor } from './extract.ts'

const broken = (extract: Extractor['extract']): Extractor => ({
  kind: 'pdf',
  parser: 'test',
  extract,
})

export const endless = broken(async () => {
  for (;;);
})

export const hungry = broken(async () => {
  const hoard: number[][] = []
  for (;;) hoard.push(new Array(10_000).fill(Math.random()))
})

export const refusing = broken(async () => {
  throw new ExtractError('Für Menschen')
})

export const crashing = broken(async () => {
  throw new TypeError('Interna')
})

export const hungryBuffers = broken(async () => {
  const hoard: Uint8Array[] = []
  for (;;) hoard.push(new Uint8Array(8 * 1024 * 1024).fill(1))
})

export const slow = broken(async () => {
  const start = Date.now()
  await new Promise((done) => setTimeout(done, 200))
  return { text: `${start}-${Date.now()}`, boxes: [], pages: [], pagesWithoutText: [] }
})

/** Wie ein Kernel, der bei vollem Container den Prozess beendet. */
export const killedFromOutside = broken(async () => {
  process.kill(process.pid, 'SIGKILL')
  return new Promise(() => {})
})
