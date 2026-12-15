/** Kleinster PDF-Schreiber für Tests: Positionen sind genau bekannt, und die CI braucht kein Werkzeug. */
export interface FixturePage {
  /** Inhaltsstrom, meist aus `at()`. Ursprung unten links. */
  content: string
  mediaBox?: number[]
  cropBox?: number[]
  rotate?: number
  userUnit?: number
}

export interface FixtureOptions {
  encrypted?: boolean
  /** Zusätzliche Einträge im Katalog, zum Beispiel eine Aktion beim Öffnen. */
  catalog?: string
}

export const PAGE = { width: 600, height: 800 }

/** Zeichen, die Schrift F2 über ihre ToUnicode-Tabelle liefert. */
export const SPECIAL = { ligature: '\\001', emoji: '\\002', twoLetters: '\\003', halfPair: '\\004' }

/** Text mit der Grundlinie bei (x, y). */
export function at(x: number, y: number, text: string, size = 10, font = 'F1'): string {
  return `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${text}) Tj ET\n`
}

/** Text ab y abwärts mit festem Zeilenabstand. */
export function column(x: number, y: number, lines: string[], leading = 12, size = 10): string {
  return lines.map((line, i) => at(x, y - i * leading, line, size)).join('')
}

const TO_UNICODE = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
/CMapName /Test def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
4 beginbfchar <01> <FB01> <02> <D83DDE00> <03> <00660066> <04> <D83D> endbfchar
endcmap end end`

export function buildPdf(pages: FixturePage[], options: FixtureOptions = {}): Uint8Array {
  const stream = (body: string) =>
    `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`
  const font = (extra: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding ${extra}>>`
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${options.catalog ?? ''} >>`,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + 2 * i} 0 R`).join(' ')}] >>`,
    font(''),
    font('/FirstChar 1 /LastChar 4 /Widths [500 1000 556 500] /ToUnicode 5 0 R '),
    stream(TO_UNICODE),
  ]
  for (const [i, page] of pages.entries()) {
    const entries = [
      `/MediaBox [${(page.mediaBox ?? [0, 0, PAGE.width, PAGE.height]).join(' ')}]`,
      page.cropBox ? `/CropBox [${page.cropBox.join(' ')}]` : '',
      page.rotate ? `/Rotate ${page.rotate}` : '',
      page.userUnit ? `/UserUnit ${page.userUnit}` : '',
    ].join(' ')
    objects.push(
      `<< /Type /Page /Parent 2 0 R ${entries} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`,
      stream(page.content),
    )
  }
  const trailer = [`/Size ${objects.length + 1} /Root 1 0 R`]
  if (options.encrypted) {
    // Prüfwerte, zu denen kein Passwort passt, auch nicht das leere.
    const value = `<${'5a'.repeat(32)}>`
    objects.push(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O ${value} /U ${value} >>`)
    trailer[0] = `/Size ${objects.length + 1} /Root 1 0 R`
    trailer.push(`/Encrypt ${objects.length} 0 R /ID [<00112233> <00112233>]`)
  }

  let file = '%PDF-1.7\n'
  const offsets = objects.map((body, i) => {
    const offset = file.length
    file += `${i + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  file += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  file += `trailer\n<< ${trailer.join(' ')} >>\nstartxref\n${xref}\n%%EOF\n`
  // latin1 stimmt im Bereich der Umlaute mit WinAnsi überein und hält Zeichen gleich Bytes.
  return new Uint8Array(Buffer.from(file, 'latin1'))
}
