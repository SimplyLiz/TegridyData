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
