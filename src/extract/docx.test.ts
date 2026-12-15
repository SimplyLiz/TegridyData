import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { splitPassages } from '../passages/split.ts'
import { docxExtractor, MAX_XML_BYTES } from './docx.ts'
import {
  buildDocx,
  buildOle,
  cell,
  type DocxOptions,
  heading,
  item,
  LIST,
  numbering,
  p,
  paragraph,
  run,
  styled,
  styles,
  table,
} from './docx-fixture.ts'
import { ExtractError } from './extract.ts'
import { isolated } from './isolated.ts'

const textOf = async (body: string, options?: DocxOptions) =>
  (await docxExtractor.extract(buildDocx(body, options))).text

async function expectRejected(bytes: Uint8Array, message: RegExp) {
  const error = await docxExtractor.extract(bytes).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(ExtractError)
  expect((error as Error).message).toMatch(message)
}

describe('Überschriften und Absätze', () => {
  it('erkennt Überschriften am Namen der Vorlage, auch aus deutschem Word', async () => {
    const result = await docxExtractor.extract(
      buildDocx(heading(1, 'Größe & Maß') + p('Für Österreich: 5 < 6 €') + heading(3, 'Tiefer')),
    )
    expect(result).toEqual({
      text: '# Größe & Maß\n\nFür Österreich: 5 < 6 €\n\n### Tiefer',
      boxes: [],
      pages: [],
      pagesWithoutText: [],
    })
  })

  it('begrenzt auf Ebene 6 und lässt leere Absätze und Überschriften weg', async () => {
    expect(await textOf(heading(7, 'Sieben') + heading(1, ' ') + p('') + p('a'))).toBe(
      '###### Sieben\n\na',
    )
  })

  it('hält eine Überschrift mit Umbruch in einer Zeile', async () => {
    const content = `${run('Teil')}<w:r><w:br/></w:r>${run('Zwei')}`
    expect(await textOf(paragraph(content, '<w:pStyle w:val="berschrift2"/>'))).toBe('## Teil Zwei')
  })

  it('macht aus Text mit # keine Überschrift, auch nicht nach einem Umbruch', async () => {
    const text = await textOf(
      heading(1, 'Echt') +
        p('# kein Titel') +
        paragraph(`${run('a')}<w:r><w:br/></w:r>${run(' ## b')}`) +
        p('x\n# c') +
        p('#tag'),
    )
    expect(text).toBe('# Echt\n\n\\# kein Titel\n\na\n \\## b\n\nx # c\n\n#tag')
    expect(splitPassages(text).map((passage) => passage.headings)).toEqual([['Echt']])
  })

  it('behält Feldinhalte und entfernt weiche Trennstriche', async () => {
    const field = `<w:fldSimple w:instr=" SEQ Abbildung ">${run('3')}</w:fldSimple>`
    const hyphens =
      '<w:r><w:t>Ver</w:t><w:softHyphen/><w:t>trag E</w:t><w:noBreakHyphen/><w:t>Mail</w:t></w:r>'
    expect(await textOf(paragraph(run('Abbildung ') + field) + paragraph(hyphens))).toBe(
      'Abbildung 3\n\nVertrag E-Mail',
    )
  })
})

describe('Listen', () => {
  it('schreibt Punkte und Nummern in aufeinanderfolgende Zeilen', async () => {
    expect(
      await textOf(
        p('vor') +
          item(LIST.bullets, 'Äpfel') +
          item(LIST.bullets, 'Boskop', 1) +
          p('zwischen') +
          item(LIST.numbers, 'eins') +
          item(LIST.numbers, 'eins a', 1) +
          item(LIST.numbers, 'zwei') +
          item(LIST.numbers, 'zwei a', 1),
      ),
    ).toBe('vor\n\n- Äpfel\n  - Boskop\n\nzwischen\n\n1. eins\n  1. eins a\n2. zwei\n  1. zwei a')
  })

  it('zählt nach einem Absatz weiter und beginnt nur bei neu gestarteten Listen von vorn', async () => {
    expect(
      await textOf(
        item(LIST.numbers, 'a') +
          p('Einschub') +
          item(LIST.numbers, 'b') +
          p('neu') +
          item(LIST.restarted, 'c') +
          item(LIST.restarted, 'd'),
      ),
    ).toBe('1. a\n\nEinschub\n\n2. b\n\nneu\n\n1. c\n2. d')
  })
})

describe('Nummern aus den Vorlagen', () => {
  const list = (id: number) => `<w:numPr><w:numId w:val="${id}"/></w:numPr>`
  const inherit = (id: string) => `<w:basedOn w:val="${id}"/>`
  const properties = (xml: string) => `<w:pPr>${xml}</w:pPr>`

  it('schreibt einen Vertrag mit § 1, (1) und a) wie Word', async () => {
    const files = numbering([
      [
        { format: 'decimal', text: '§ %1', style: 'berschrift1' },
        { format: 'decimal', text: '(%2)' },
        { format: 'lowerLetter', text: '%3)' },
        { format: 'lowerRoman', text: '%3.%4' },
      ],
    ])
    Object.assign(files, styles([['berschrift1', 'heading 1', properties(list(1))]]))
    expect(
      await textOf(
        heading(1, 'Gegenstand') +
          item(1, 'Der Anbieter liefert:', 1) +
          item(1, 'Öfen', 2) +
          item(1, 'Kamine', 2) +
          item(1, 'innen', 3) +
          p('Zwischentext') +
          item(1, 'Mehr nicht.', 1) +
          heading(1, 'Vergütung') +
          item(1, 'Der Preis beträgt 62 €.', 1) +
          item(1, 'netto', 2),
        { files },
      ),
    ).toBe(
      [
        '# § 1 Gegenstand',
        '  (1) Der Anbieter liefert:\n    a) Öfen\n    b) Kamine\n      b.i innen',
        'Zwischentext',
        '  (2) Mehr nicht.',
        '# § 2 Vergütung',
        '  (1) Der Preis beträgt 62 €.\n    a) netto',
      ].join('\n\n'),
    )
  })

  const decimals = [
    { format: 'decimal', text: '%1', style: 'berschrift1' },
    { format: 'decimal', text: '%1.%2', style: 'berschrift2' },
    { format: 'decimal', text: '%1.%2.%3', style: 'berschrift3' },
  ]
  const numberedHeadings = {
    files: {
      ...numbering([decimals]),
      ...styles([
        ['berschrift1', 'heading 1', properties(list(1))],
        ['berschrift2', 'heading 2', inherit('berschrift1')],
        ['berschrift3', 'heading 3', inherit('berschrift1')],
      ]),
    },
  }

  it('nummeriert Überschriften über ihre Formatvorlage', async () => {
    expect(
      await textOf(
        heading(1, 'A') + heading(2, 'B') + heading(1, 'C') + heading(2, 'D') + heading(2, 'E'),
        numberedHeadings,
      ),
    ).toBe('# 1 A\n\n## 1.1 B\n\n# 2 C\n\n## 2.1 D\n\n## 2.2 E')
  })

  // Erwartete Nummern hat Word 16 angezeigt, siehe docs/checks/2026-12-15-word-numbering.md.
  it('zählt eine übersprungene Ebene mit ihrem Startwert mit', async () => {
    expect(
      await textOf(
        heading(1, 'A') + heading(3, 'B') + heading(2, 'C') + heading(3, 'D'),
        numberedHeadings,
      ),
    ).toBe('# 1 A\n\n### 1.1.1 B\n\n## 1.2 C\n\n### 1.2.1 D')

    const files = numbering([
      [
        { format: 'decimal', text: '§ %1', start: 2 },
        { format: 'decimal', text: '(%2)' },
        { format: 'lowerLetter', text: '%3)' },
      ],
    ])
    expect(
      await textOf(item(1, 'a', 2) + item(1, 'b', 1) + item(1, 'c') + item(1, 'd', 1), { files }),
    ).toBe('    a) a\n  (2) b\n§ 3 c\n  (1) d')
  })

  it('legt sich nicht fest, wenn eine neu gestartete Liste eine Ebene überspringt', async () => {
    const restart = (id: number, template: number, starts: number[]) =>
      `<w:num w:numId="${id}"><w:abstractNumId w:val="${template}"/>${starts.map((start, i) => `<w:lvlOverride w:ilvl="${i}"><w:startOverride w:val="${start}"/></w:lvlOverride>`).join('')}</w:num>`
    const template = [
      { format: 'decimal', text: '%1', start: 2 },
      { format: 'decimal', text: '%1.%2', start: 4 },
    ]
    const files = numbering(
      [template, template, template],
      restart(4, 1, [2, 4]) + restart(5, 2, [7, 4]) + restart(6, 3, [7, 9]),
    )
    const body = (list: number) =>
      item(list, 'a', 1) + item(list, 'b', 1) + item(list, 'c') + item(list, 'd', 1)
    // Gleicher Startwert in Vorlage und Liste: Nur der nächste Absatz der Ebene bleibt offen.
    expect(await textOf(body(4), { files })).toBe('  2.4 a\n  2.5 b\n- c\n  - d')
    expect(await textOf(body(5), { files })).toBe('  - a\n  - b\n- c\n  - d')
    expect(await textOf(item(3, 'x') + body(6), { files })).toBe('2 x\n  - a\n  - b\n- c\n  - d')

    // Hat der Neustart einmal gegriffen, gilt sein Startwert auch beim nächsten Sprung.
    const deep = [...template, { format: 'decimal', text: '%1.%2.%3' }]
    const override =
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="1"><w:startOverride w:val="9"/></w:lvlOverride></w:num>'
    expect(
      await textOf(
        item(2, 'a') + item(2, 'b', 1) + item(2, 'c') + item(2, 'd', 2) + item(2, 'e', 1),
        { files: numbering([deep], override) },
      ),
    ).toBe('2 a\n  2.9 b\n3 c\n    3.9.1 d\n  3.10 e')
  })

  it('achtet auf abgeschaltete Nummerierung und zählt leere Absätze mit', async () => {
    const off = styled('berschrift1', 'Anhang', list(0))
    expect(
      await textOf(heading(1, 'A') + off + heading(1, '') + heading(1, 'B'), numberedHeadings),
    ).toBe('# 1 A\n\n# Anhang\n\n# 3 B')
  })

  it.each([
    ['decimal', 4, '4'],
    ['decimalZero', 4, '04'],
    ['upperLetter', 3, 'C'],
    ['lowerLetter', 28, 'bb'],
    ['upperRoman', 1994, 'MCMXCIV'],
    ['lowerRoman', 4, 'iv'],
  ])('schreibt %s ab %i als %s', async (format, start, expected) => {
    const files = numbering([[{ format, start, text: 'Nr. %1:' }]])
    expect(await textOf(item(1, 'x'), { files })).toBe(`Nr. ${expected}: x`)
  })

  it('setzt einen Strich, wo die Nummer nicht sicher ist', async () => {
    const lists =
      '<w:num w:numId="3"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>'
    const files = numbering(
      [[{ format: 'chineseCounting', text: '%1.' }], [{ format: 'decimal', text: '%1.' }]],
      lists,
    )
    expect(
      await textOf(
        item(1, 'unbekannt') +
          p('-') +
          item(2, 'eins') +
          item(3, 'neu ab 5') +
          item(3, 'sechs') +
          item(2, 'zurück'),
        { files },
      ),
    ).toBe('- unbekannt\n\n-\n\n1. eins\n5. neu ab 5\n6. sechs\n- zurück')
  })

  it('beachtet lvlRestart und isLgl', async () => {
    const files = numbering([
      [
        { format: 'upperRoman', text: '%1' },
        { format: 'decimal', text: 'Art. %2', extra: '<w:lvlRestart w:val="0"/>' },
        { format: 'decimal', text: '%1.%2.%3', extra: '<w:isLgl/>' },
      ],
    ])
    expect(
      await textOf(
        item(1, 'a') + item(1, 'b', 1) + item(1, 'c') + item(1, 'd', 1) + item(1, 'e', 2),
        { files },
      ),
    ).toBe('I a\n  Art. 1 b\nII c\n  Art. 2 d\n    2.2.1 e')
  })

  it('zählt Absätze in Zellen mit, Gelöschtes und Verschobenes nicht', async () => {
    const gone = (mark: string) =>
      paragraph(
        '<w:del><w:r><w:delText>weg</w:delText></w:r></w:del>',
        `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:rPr><w:${mark} w:id="1"/></w:rPr>`,
      )
    expect(
      await textOf(
        item(LIST.numbers, 'a') +
          table([[cell(item(LIST.numbers, '')), cell(p('Öl'))]]) +
          gone('del') +
          gone('moveFrom') +
          item(LIST.numbers, 'b'),
      ),
    ).toBe('1. a\n\n| 2. | Öl |\n\n3. b')
  })

  it('erkennt eigene Vorlagen über basedOn und outlineLvl als Überschriften', async () => {
    const files = styles([
      ['berschrift2', 'heading 2', ''],
      ['Firma', 'Firma Titel', inherit('berschrift2')],
      ['FirmaNeu', 'Firma Titel neu', inherit('Firma')],
      ['Gliederung', 'Gliederung', properties('<w:outlineLvl w:val="3"/>')],
      [
        'Verzeichnis',
        'TOC Heading',
        inherit('berschrift2') + properties('<w:outlineLvl w:val="9"/>'),
      ],
      ['Kreis', 'Kreis', inherit('Kreis')],
    ])
    const ids = ['FirmaNeu', 'Gliederung', 'Verzeichnis', 'Kreis']
    expect(await textOf(ids.map((id) => styled(id, id)).join(''), { files })).toBe(
      '## FirmaNeu\n\n#### Gliederung\n\nVerzeichnis\n\nKreis',
    )
  })
})

describe('Tabellen', () => {
  it('schreibt je Zeile eine Zeile und hält Zellen einzeilig', async () => {
    expect(
      await textOf(
        p('Preise') +
          table([
            [cell(p('Tarif')), cell(p('Preis'))],
            [cell(p('Größe') + p('M|L')), cell(p(''))],
          ]),
      ),
    ).toBe('Preise\n\n| Tarif | Preis |\n| Größe M\\|L |  |')
  })

  it('hält die Spalten bei verbundenen Zellen', async () => {
    const start = '<w:vMerge w:val="restart"/>'
    expect(
      await textOf(
        table([
          [cell(p('breit'), '<w:gridSpan w:val="2"/>'), cell(p('c'))],
          [cell(p('hoch'), start), cell(p('1')), cell(p('2'))],
          [cell(p(''), '<w:vMerge/>'), cell(p('3')), cell(p('4'))],
        ]),
      ),
    ).toBe('| breit |  | c |\n| hoch | 1 | 2 |\n|  | 3 | 4 |')
  })

  it('verliert eine Tabelle in einer Zelle nicht', async () => {
    const inner = table([[cell(p('innen 1')), cell(p('innen 2'))]])
    expect(await textOf(table([[cell(p('außen') + inner + p('')), cell(p('b'))]]))).toBe(
      '| außen innen 1 innen 2 | b |',
    )
  })
})

describe('Änderungen und Fußnoten', () => {
  it('übernimmt Eingefügtes und lässt Gelöschtes weg', async () => {
    const changed =
      run('Der Preis beträgt ') +
      '<w:del w:id="1"><w:r><w:delText>54 €</w:delText></w:r></w:del>' +
      `<w:ins w:id="2">${run('62 €')}</w:ins>` +
      `<w:moveFrom w:id="3">${run('weg')}</w:moveFrom><w:moveTo w:id="4">${run(' neu')}</w:moveTo>`
    expect(await textOf(paragraph(changed))).toBe('Der Preis beträgt 62 € neu')
  })

  const deletedMark = '<w:rPr><w:del w:id="1"/></w:rPr>'
  const deletedText = '<w:del w:id="2"><w:r><w:delText>weg</w:delText></w:r></w:del>'

  it('verbindet Absätze über eine gelöschte Absatzmarke nur mit einem folgenden Absatz', async () => {
    const before = paragraph(run('vor '), deletedMark)
    const cells = table([[cell(p('Z1')), cell(p('Z2'))]])
    expect(await textOf(before + p('nach'))).toBe('vor nach')
    expect(await textOf(`${before}<w:bookmarkStart w:id="5" w:name="x"/>${p('nach')}`)).toBe(
      'vor nach',
    )
    expect(await textOf(before + cells)).toBe('vor\n\n| Z1 | Z2 |')
    expect(await textOf(before + paragraph(deletedText, deletedMark) + cells)).toBe(
      'vor\n\n| Z1 | Z2 |',
    )
    expect(await textOf(p('erster') + before)).toBe('erster\n\nvor')
  })

  it('zählt einen ganz gelöschten oder verborgenen Listenpunkt vor einer Tabelle nicht mit', async () => {
    const list = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${LIST.numbers}"/></w:numPr>`
    const vanish = '<w:rPr><w:vanish/></w:rPr>'
    for (const gone of [
      paragraph(deletedText, list + deletedMark),
      paragraph(`<w:r>${vanish}<w:t>geheim</w:t></w:r>`, list + vanish),
    ]) {
      const body =
        item(LIST.numbers, 'a') + gone + table([[cell(p('Z'))]]) + item(LIST.numbers, 'b')
      expect(await textOf(body)).toBe('1. a\n\n| Z |\n\n2. b')
    }
  })

  it('lässt verborgenen Text weg, aber nicht früher verborgenen', async () => {
    const styledRun = (properties: string, text: string) =>
      `<w:r><w:rPr>${properties}</w:rPr><w:t>${text}</w:t></w:r>`
    expect(
      await textOf(
        paragraph(
          run('sichtbar') +
            styledRun('<w:b/><w:vanish/>', ' geheim') +
            styledRun('<w:vanish w:val="0"/>', ' eins') +
            styledRun('<w:webHidden/>', ' zwei') +
            styledRun('<w:rPrChange w:id="1"><w:rPr><w:vanish/></w:rPr></w:rPrChange>', ' drei'),
        ),
      ),
    ).toBe('sichtbar eins zwei drei')
  })

  it('setzt Fuß- und Endnoten hinter den Absatz, zu dem sie gehören', async () => {
    const reference = (type: string, id: number) => `<w:r><w:${type}Reference w:id="${id}"/></w:r>`
    expect(
      await textOf(
        paragraph(run('Erstens') + reference('footnote', 7) + reference('endnote', 7)) +
          item(LIST.bullets, 'Punkt').replace('</w:p>', `${reference('footnote', 8)}</w:p>`) +
          p('Zweitens'),
        {
          footnotes: {
            7: p('Fußnote ä') + p('zweiter Absatz'),
            8: paragraph(run('Rund') + reference('footnote', 8)),
          },
          endnotes: { 7: p('Endnote') },
        },
      ),
    ).toBe(
      'Erstens[^1][^E1]\n\n[^1]: Fußnote ä zweiter Absatz\n\n[^E1]: Endnote\n\n- Punkt[^2]\n\n[^2]: Rund[^2]\n\nZweitens',
    )
  })
})

describe('Unlesbare Dateien', () => {
  const good = buildDocx(p('a'.repeat(50)))

  it('meldet beschädigte Dateien', async () => {
    await expectRejected(good.slice(0, good.length / 2), /beschädigt/)
    await expectRejected(strToU8('PK\x03\x04 kaputt'), /beschädigt/)
    await expectRejected(new Uint8Array(), /beschädigt/)
    await expectRejected(
      buildDocx('', { files: { 'word/document.xml': strToU8('<w:document><w:p>') } }),
      /beschädigt/,
    )
  })

  it('unterscheidet Passwortschutz und altes Format', async () => {
    await expectRejected(buildOle('EncryptedPackage'), /Passwort/)
    await expectRejected(buildOle('WordDocument'), /alte Word-Format/)
  })

  it('lehnt andere Archive ab', async () => {
    await expectRejected(zipSync({ 'xl/workbook.xml': strToU8('<a/>') }), /kein Word-Dokument/)
  })

  it('meldet Dateien ohne Text', async () => {
    await expectRejected(buildDocx(p(' ')), /keinen lesbaren Text/)
  })

  it('bricht ab, bevor eine Zip-Bombe entpackt wird', async () => {
    const bomb = buildDocx(p('a'), { files: { 'word/x.xml': new Uint8Array(MAX_XML_BYTES) } })
    expect(bomb.length).toBeLessThan(100_000)
    await expectRejected(bomb, /zu groß/)
  })

  it('entpackt nie mehr als angegeben, auch bei gefälschter Größe', async () => {
    const forged = Buffer.from(buildDocx(p('a'.repeat(5_000_000))))
    // Größe im Inhaltsverzeichnis: 24 Byte hinter der Signatur, der Name ab Byte 46.
    const entry = forged.lastIndexOf('word/document.xml') - 46
    expect(forged.readUInt32LE(entry)).toBe(0x02014b50)
    forged.writeUInt32LE(100, entry + 24)
    await expectRejected(new Uint8Array(forged), /beschädigt/)
  })

  it('liest Bilder nicht ein', async () => {
    const image = { 'word/media/image1.png': new Uint8Array(MAX_XML_BYTES + 1) }
    expect(await textOf(p('Text'), { files: image })).toBe('Text')
  })
})

it('läuft im eigenen Thread', async () => {
  const thread = isolated(docxExtractor, new URL('./docx.ts', import.meta.url), 'docxExtractor')
  expect((await thread.extract(buildDocx(heading(1, 'Über')))).text).toBe('# Über')
  await expect(thread.extract(buildOle('EncryptedPackage'))).rejects.toThrow(ExtractError)
})
