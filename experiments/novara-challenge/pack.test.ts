import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { expect, it } from 'vitest'
import { docxExtractor } from '../../src/extract/docx.ts'
import { mdExtractor } from '../../src/extract/md.ts'
import { pdfExtractor } from '../../src/extract/pdf.ts'
import { txtExtractor } from '../../src/extract/txt.ts'

interface Case {
  id: string
  selected_documents: string[]
  evidence: { document_id: string; quote: string }[]
}

const read = (path: string) => readFileSync(join(import.meta.dirname, path))
const gold = (name: string) => JSON.parse(read(`gold/${name}.json`).toString())
const manifest: Record<string, { path: string; sha256: string }> = gold('manifest')
const cases: Case[] = gold('qa_cases')

const extractors = {
  '.pdf': pdfExtractor,
  '.docx': docxExtractor,
  '.md': mdExtractor,
  '.txt': txtExtractor,
}
const flat = (s: string) => s.replace(/\s+/g, ' ')

const texts = new Map<string, string>()
const emptyPages = new Map<string, number[]>()
for (const [id, { path }] of Object.entries(manifest)) {
  const extracted = await extractors[extname(path) as keyof typeof extractors].extract(read(path))
  texts.set(id, flat(extracted.text))
  emptyPages.set(id, extracted.pagesWithoutText)
}

function checkEvidence({ selected_documents, evidence }: Case) {
  for (const { document_id, quote } of evidence) {
    expect(selected_documents).toContain(document_id)
    expect(texts.get(document_id)?.split(flat(quote)).length, `${document_id}: ${quote}`).toBe(2)
  }
}

it.each(Object.entries(manifest))('%s ist unverändert', (_, { path, sha256 }) => {
  expect(createHash('sha256').update(read(path)).digest('hex')).toBe(sha256)
})

it.each(cases)('$id: Sollbelege stehen genau einmal da', checkEvidence)

it('meldet nur die Bildseite von D23 als leer', () => {
  expect([...emptyPages].filter(([, pages]) => pages.length > 0)).toEqual([['D23', [3]]])
})
