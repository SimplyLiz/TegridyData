import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { buildDocx, buildOle, p } from '../extract/docx-fixture.ts'
import { detectKind } from './file-kind.ts'

const text = strToU8('# Grüße\n')
const docx = buildDocx(p('a'))

describe('detectKind', () => {
  it('erkennt PDF am Inhalt, egal wie die Datei heißt', () => {
    expect(detectKind(strToU8('%PDF-1.7'), 'a.docx')).toBe('pdf')
    expect(detectKind(text, 'a.pdf')).toBeNull()
  })

  it('trennt Markdown und Text an der Endung', () => {
    expect(detectKind(text, 'a.md')).toBe('md')
    expect(detectKind(text, 'A.MARKDOWN')).toBe('md')
    expect(detectKind(text, 'a.txt')).toBe('txt')
    expect(detectKind(text, 'md')).toBe('txt')
    expect(detectKind(Uint8Array.of(0x23, 0), 'a.md')).toBeNull()
  })

  it('erkennt Word am Inhalt oder als Archiv mit passender Endung', () => {
    expect(detectKind(docx, 'ohne-endung')).toBe('docx')
    expect(detectKind(docx.slice(0, 200), 'a.DOCX')).toBe('docx')
    expect(detectKind(docx.slice(0, 200), 'a.zip')).toBeNull()
  })

  it('lehnt andere Archive und falsche .docx ab', () => {
    for (const name of ['xl/workbook.xml', 'ppt/presentation.xml', 'notiz.txt']) {
      expect(detectKind(zipSync({ [name]: text }), 'a.xlsx')).toBeNull()
    }
    expect(detectKind(text, 'a.docx')).toBeNull()
  })

  it('gibt geschützte und alte Word-Dateien nur unter .docx an den Extractor', () => {
    expect(detectKind(buildOle('EncryptedPackage'), 'a.docx')).toBe('docx')
    expect(detectKind(buildOle('WordDocument'), 'a.doc')).toBeNull()
    expect(detectKind(buildOle('Workbook'), 'a.xls')).toBeNull()
  })
})
