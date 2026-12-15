import { strToU8, type Zippable, zipSync } from 'fflate'

/** Kleinster Word-Schreiber für Tests. Vorlagen heißen wie in einem deutschen Word. */

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const DOCUMENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'

/** Nummerierung: `bullets` sind Punkte, `restarted` nutzt die Vorlage von `numbers` neu ab 1. */
export const LIST = { bullets: 1, numbers: 2, restarted: 3 }

const level = (format: string) =>
  [0, 1]
    .map(
      (i) =>
        `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="%${i + 1}."/></w:lvl>`,
    )
    .join('')

const NUMBERING = `<w:numbering ${W}>
<w:abstractNum w:abstractNumId="0">${level('bullet')}</w:abstractNum>
<w:abstractNum w:abstractNumId="1">${level('decimal')}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
</w:numbering>`

const STYLES = `<w:styles ${W}>${[1, 2, 3, 4, 5, 6, 7]
  .map(
    (i) =>
      `<w:style w:type="paragraph" w:styleId="berschrift${i}"><w:name w:val="heading ${i}"/></w:style>`,
  )
  .join('')}</w:styles>`

const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const run = (text: string) => `<w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`

/** Absatz aus fertigem XML, meist aus `run()`. */
export const paragraph = (content: string, properties = '') =>
  `<w:p><w:pPr>${properties}</w:pPr>${content}</w:p>`

export const p = (text: string) => paragraph(run(text))

export const heading = (depth: number, text: string) =>
  paragraph(run(text), `<w:pStyle w:val="berschrift${depth}"/>`)

export const item = (list: number, text: string, depth = 0) =>
  paragraph(run(text), `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${list}"/></w:numPr>`)

/** Zelle aus fertigen Absätzen. */
export const cell = (content: string, properties = '') =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${content}</w:tc>`

export const table = (rows: string[][]) =>
  `<w:tbl>${rows.map((cells) => `<w:tr>${cells.join('')}</w:tr>`).join('')}</w:tbl>`

export interface LevelOptions {
  format: string
  text: string
  start?: number
  /** Formatvorlage, die diese Ebene benutzt. */
  style?: string
  /** Weitere Angaben als XML. */
  extra?: string
}

/** `numbering.xml` mit einer Vorlage je Eintrag; Liste n nutzt Vorlage n (ab 1). */
export function numbering(templates: LevelOptions[][], lists = ''): Zippable {
  const levels = (template: LevelOptions[]) =>
    template
      .map(
        ({ format, text, start = 1, style, extra = '' }, i) =>
          `<w:lvl w:ilvl="${i}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/>${extra}${style ? `<w:pStyle w:val="${style}"/>` : ''}<w:lvlText w:val="${text}"/></w:lvl>`,
      )
      .join('')
  const xml = [
    ...templates.map(
      (template, i) =>
        `<w:abstractNum w:abstractNumId="${i + 1}">${levels(template)}</w:abstractNum>`,
    ),
    ...templates.map(
      (_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i + 1}"/></w:num>`,
    ),
    lists,
  ]
  return { 'word/numbering.xml': strToU8(`<w:numbering ${W}>${xml.join('')}</w:numbering>`) }
}

/** `styles.xml` aus Einträgen [Kennung, Name, Inhalt als XML]. */
export function styles(entries: [string, string, string][]): Zippable {
  const xml = entries.map(
    ([id, name, content]) =>
      `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${content}</w:style>`,
  )
  return { 'word/styles.xml': strToU8(`<w:styles ${W}>${xml.join('')}</w:styles>`) }
}

export const styled = (style: string, text: string, properties = '') =>
  paragraph(run(text), `<w:pStyle w:val="${style}"/>${properties}`)

export interface DocxOptions {
  footnotes?: Record<number, string>
  endnotes?: Record<number, string>
  /** Zusätzliche oder ersetzte Dateien im Archiv. */
  files?: Zippable
}

function notes(type: 'footnote' | 'endnote', bodies: Record<number, string>): string {
  const entries = Object.entries(bodies).map(
    ([id, body]) => `<w:${type} w:id="${id}">${body}</w:${type}>`,
  )
  return `<w:${type}s ${W}><w:${type} w:type="separator" w:id="-1"><w:p/></w:${type}>${entries.join('')}</w:${type}s>`
}

export function buildDocx(body: string, options: DocxOptions = {}): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${DOCUMENT_TYPE}"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ),
    'word/styles.xml': strToU8(STYLES),
    'word/numbering.xml': strToU8(NUMBERING),
    'word/footnotes.xml': strToU8(notes('footnote', options.footnotes ?? {})),
    'word/endnotes.xml': strToU8(notes('endnote', options.endnotes ?? {})),
    ...options.files,
  })
}

/** Nur der Anfang eines OLE-Containers, wie ihn altes Word und verschlüsselte Dateien haben. */
export function buildOle(entry: string): Uint8Array {
  const signature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
  return Uint8Array.from([...signature, ...new Uint8Array(504), ...Buffer.from(entry, 'utf16le')])
}
