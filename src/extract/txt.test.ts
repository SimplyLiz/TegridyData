import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { ExtractError } from './extract.ts'
import { txtExtractor } from './txt.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

describe('txtExtractor', () => {
  it('gibt jeden Text unverändert zurück', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ unit: 'binary' }), async (text) => {
        fc.pre(!text.startsWith('﻿'))
        expect((await txtExtractor.extract(bytes(text))).text).toBe(text)
      }),
    )
  })

  it('normalisiert weder Zeilenenden noch Unicode', async () => {
    const text = '  a\r\nü ü 👩‍🔧\t\n\n'
    expect(await txtExtractor.extract(bytes(text))).toMatchObject({ text, boxes: [], pages: [] })
  })

  it('entfernt genau ein BOM am Anfang', async () => {
    expect((await txtExtractor.extract(bytes('﻿Hallo ﻿'))).text).toBe('Hallo ﻿')
  })

  it('lehnt ungültiges UTF-8 ab, statt Zeichen zu ersetzen', async () => {
    await expect(txtExtractor.extract(Uint8Array.of(0x47, 0xfc, 0x6e))).rejects.toThrow(
      ExtractError,
    )
  })
})
