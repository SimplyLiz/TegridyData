import { describe, expect, it } from 'vitest'
import { ExtractError } from './extract.ts'
import { mdExtractor } from './md.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('mdExtractor', () => {
  it('lässt Auszeichnung, Leerraum und Zeilenenden unverändert', async () => {
    const text = '# Über uns\r\n\r\n* a  \n\n\n| ä | b |\n<b>x</b> \\# \t'
    expect(await mdExtractor.extract(bytes(`﻿${text}`))).toEqual({
      text,
      boxes: [],
      pages: [],
      pagesWithoutText: [],
    })
  })

  it('meldet sich als eigener Typ', () => {
    expect(mdExtractor).toMatchObject({ kind: 'md', parser: 'md-1' })
  })

  it('lehnt ungültiges UTF-8 ab', async () => {
    await expect(mdExtractor.extract(Uint8Array.of(0x23, 0x20, 0xfc))).rejects.toThrow(ExtractError)
  })
})
