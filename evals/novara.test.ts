import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { expect, it } from 'vitest'
import { docxExtractor } from '../src/extract/docx.ts'
import { mdExtractor } from '../src/extract/md.ts'
import { pdfExtractor } from '../src/extract/pdf.ts'
import { loadNovara, NOVARA_DIR } from './novara.ts'

const suite = loadNovara()
const extractors = { '.pdf': pdfExtractor, '.docx': docxExtractor, '.md': mdExtractor }
const flat = (s: string) => s.replace(/\s+/g, ' ')

const texts = new Map<string, string>()
for (const [id, path] of Object.entries(suite.documents)) {
  const extractor = extractors[extname(path) as keyof typeof extractors]
  texts.set(id, flat((await extractor.extract(readFileSync(join(NOVARA_DIR, path)))).text))
}

const questions = suite.steps.flatMap((step) => step.questions)

it.each(questions)('$id: Sollbelege stehen genau einmal im Dokument', ({ evidence, status }) => {
  expect(evidence.length === 0).toBe(status === 'keine-antwort')
  for (const { document, quote } of evidence) {
    expect(texts.get(document)?.split(flat(quote)).length, `${document}: ${quote}`).toBe(2)
  }
})

it('fragt und ändert nur, was vorher hochgeladen wurde', () => {
  const uploaded = new Set<string>()
  const asked = new Set<string>()
  for (const { action, expect: expected, questions } of suite.steps) {
    if (action.type === 'neue Fassung') expect(uploaded).toContain(action.of)
    for (const id of action.documents) {
      expect(texts.has(id)).toBe(true)
      const isUpload = action.type === 'hochladen' || action.type === 'neue Fassung'
      expect(uploaded.has(id), id).toBe(!isUpload)
      uploaded.add(id)
    }
    for (const id of expected.outdated) expect(asked).toContain(id)
    for (const { documents } of expected.conflicts)
      for (const id of documents) expect(uploaded).toContain(id)
    for (const { id, evidence } of questions) {
      expect(asked.has(id), id).toBe(false)
      asked.add(id)
      for (const { document } of evidence) expect(uploaded).toContain(document)
    }
  }
  expect([...uploaded].sort()).toEqual(Object.keys(suite.documents).sort())
})

it('Fassung 1.1 ändert nur die Kopfzeile', () => {
  const header = /NOVARA SYSTEMS PR-2026 v1\.\d \| \d\d\.\d\d\.\d{4}/g
  expect(texts.get('09')).not.toBe(texts.get('02'))
  expect(texts.get('09')?.replace(header, '')).toBe(texts.get('02')?.replace(header, ''))
})
