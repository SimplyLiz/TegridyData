import { strFromU8, strToU8, type Unzipped, unzipSync, zipSync } from 'fflate'
import mammoth from 'mammoth'
import { HIDDEN_STYLE, markHiddenRuns, settleParagraphMarks } from './docx-marks.ts'
import { type DirectNumbering, type Label, WordStyles } from './docx-numbering.ts'
import { ExtractError, type ExtractedText, type Extractor } from './extract.ts'

/**
 * Entpackte Größe aller XML-Teile zusammen. Bilder werden nie entpackt und zählen nicht. Der Import
 * nimmt höchstens 100.000 Zeichen Text an, das sind rund 100 Byte XML je Zeichen.
 */
export const MAX_XML_BYTES = 10 * 1024 * 1024

/** Mehr Spalten lässt Word nicht zu. */
const MAX_COLUMNS = 63

const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0]

export const docxExtractor: Extractor = { kind: 'docx', parser: 'docx-2', extract }

async function extract(bytes: Uint8Array): Promise<ExtractedText> {
  const parts = openZip(bytes)
  const styles = readStyles(parts)
  const text = renderDocument(await readDocument(prepare(parts)), styles)
  if (text === '') throw new ExtractError('Die Word-Datei enthält keinen lesbaren Text.')
  return { text, boxes: [], pages: [], pagesWithoutText: [] }
}

// --- Datei öffnen ---

const damaged = (cause?: unknown) =>
  new ExtractError(
    'Die Word-Datei ist beschädigt. Bitte in Word öffnen, neu speichern und erneut hochladen.',
    { cause },
  )

/** Nur die XML-Teile, ohne Kommentare: Sie gehören nicht zum Text. */
function openZip(bytes: Uint8Array): Unzipped {
  if (OLE_SIGNATURE.every((byte, i) => bytes[i] === byte)) {
    throw new ExtractError(
      Buffer.from(bytes).includes(Buffer.from('EncryptedPackage', 'utf16le'))
        ? 'Die Word-Datei ist mit einem Passwort geschützt. Bitte eine ungeschützte Fassung hochladen.'
        : 'Die Datei hat das alte Word-Format. Bitte in Word als .docx speichern und erneut hochladen.',
    )
  }
  const names: string[] = []
  let size = 0
  let parts: Unzipped
  try {
    parts = unzipSync(bytes, {
      filter({ name, originalSize }) {
        names.push(name)
        if (!/\.(xml|rels)$/i.test(name) || /(^|\/)comments[^/]*\.xml$/i.test(name)) return false
        // Mehr als die angegebene Größe schreibt fflate nie, eine falsche Angabe hilft also nicht.
        size += originalSize
        if (size > MAX_XML_BYTES) {
          throw new ExtractError('Die Word-Datei ist zu groß: Entpackt enthält sie zu viel Text.')
        }
        return true
      },
    })
  } catch (error) {
    throw error instanceof ExtractError ? error : damaged(error)
  }
  if (!names.some((name) => name.startsWith('word/'))) {
    throw new ExtractError('Die Datei ist kein Word-Dokument. Bitte als .docx speichern.')
  }
  return parts
}

const STYLES_PART = /^word\/styles\d*\.xml$/
const NUMBERING_PART = /^word\/numbering\d*\.xml$/

function readStyles(parts: Unzipped): WordStyles {
  const read = (pattern: RegExp) => {
    const name = Object.keys(parts).find((part) => pattern.test(part))
    return name && new TextDecoder().decode(parts[name])
  }
  try {
    return new WordStyles(read(STYLES_PART), read(NUMBERING_PART))
  } catch (error) {
    throw damaged(error)
  }
}

/**
 * Gleicht aus, was mammoth übergeht. Im XML steht `<` nur vor Tags, Ersetzen ist hier sicher.
 *
 * Außerdem verrät mammoth am Absatz weder Liste noch Vorlage, sondern nur die Ebene aus
 * `numbering.xml`. Jede Angabe bekommt deshalb dort eine eigene Ebene, die sie als Namen trägt.
 */
function prepare(parts: Unzipped): Unzipped {
  const numberings = new Map<string, number>()
  const prepared: Unzipped = {}
  for (const [name, bytes] of Object.entries(parts)) {
    if (NUMBERING_PART.test(name)) continue
    if (!/^word\/[^/]+\.xml$/.test(name) || STYLES_PART.test(name)) {
      prepared[name] = bytes
      continue
    }
    // latin1 bildet jedes Byte auf ein Zeichen ab und zurück.
    const xml = strFromU8(bytes, true)
      // Inhalt einfacher Felder, etwa die Nummer in „Abbildung 3“, ginge sonst verloren.
      .replace(/<(\/?)w:(?:fldSimple|bdo|dir)\b/g, '<$1w:smartTag')
      .replace(/<(\/?)w:cr\b/g, '<$1w:br')
      .replace(/<(\/?)w:ptab\b/g, '<$1w:tab')
      // Weggeschobene Absätze blieben sonst als leere Listenpunkte stehen und zählten mit.
      .replace(/<(\/?)w:moveFrom(?=[\s/>])/g, '<$1w:del')
      .replace(/<w:numPr\s*>([\s\S]*?)<\/w:numPr>/g, (_, content: string) => {
        const list = /<w:numId\s[^>]*?w:val\s*=\s*["'](\d+)["']/.exec(content)?.[1] ?? ''
        const level = /<w:ilvl\s[^>]*?w:val\s*=\s*["'](\d+)["']/.exec(content)?.[1] ?? ''
        const key = `${list}/${level}`
        const id = numberings.get(key) ?? numberings.size + 1
        numberings.set(key, id)
        return `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`
      })
    prepared[name] = strToU8(settleParagraphMarks(markHiddenRuns(xml)), true)
  }
  const templates = [...numberings].map(
    ([key, id]) =>
      `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:pStyle w:val="${key}"/></w:lvl></w:abstractNum><w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`,
  )
  prepared['word/numbering.xml'] = strToU8(
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${templates.join('')}</w:numbering>`,
  )
  return prepared
}

// --- Dokumentbaum von mammoth ---

interface Node {
  type: string
  children?: Node[]
  value?: string
  checked?: boolean
  styleId?: string | null
  /** `paragraphStyleId` trägt die Angabe aus `prepare()`: „Liste/Ebene“, beides kann fehlen. */
  numbering?: { paragraphStyleId?: string } | null
  noteType?: string
  noteId?: string
  colSpan?: number
  rowSpan?: number
}

interface Document extends Node {
  notes: { resolve(reference: Node): { body: Node[] } | null }
}

/** Nimmt mammoth den Baum vor der Ausgabe ab. HTML entsteht keins, Bilder werden nie gelesen. */
async function readDocument(parts: Unzipped): Promise<Document> {
  let document: Document | undefined
  try {
    await mammoth.convertToHtml(
      { buffer: Buffer.from(zipSync(parts, { level: 0 })) },
      {
        externalFileAccess: false,
        transformDocument(read: Document) {
          document = read
          return { ...read, children: [] }
        },
      },
    )
  } catch (error) {
    throw damaged(error)
  }
  if (!document) throw damaged()
  return document
}

// --- Text erzeugen ---

function renderDocument(document: Document, styles: WordStyles): string {
  const blocks: string[] = []
  let list: string[] = []
  const noteLabels = new Map<string, string>()
  const noteCounts = { footnote: 0, endnote: 0 }
  const openNotes: { label: string; reference: Node }[] = []
  let inNote = false

  function noteMark(reference: Node): string {
    const type = reference.noteType === 'endnote' ? 'endnote' : 'footnote'
    const key = `${type}-${reference.noteId}`
    let label = noteLabels.get(key)
    if (!label) {
      noteCounts[type]++
      label = `[^${type === 'endnote' ? 'E' : ''}${noteCounts[type]}]`
      noteLabels.set(key, label)
      openNotes.push({ label, reference })
    }
    return label
  }

  function inline(node: Node): string {
    switch (node.type) {
      case 'text':
        return cleanText(node.value ?? '')
      case 'run':
        return node.styleId === HIDDEN_STYLE ? '' : content(node)
      case 'tab':
        return '\t'
      case 'break':
        return '\n'
      case 'checkbox':
        return node.checked ? '☒' : '☐'
      case 'noteReference':
        return noteMark(node)
      // Tabelle in einer Zelle oder Fußnote: nur ihr Text.
      case 'table':
      case 'tableRow':
        return (node.children ?? []).map(inline).join(' ')
      case 'tableCell':
        return oneLine(node.children ?? [])
      // Absatz in einer Zelle oder Fußnote. Zellen enthalten oft nichts als ihre Nummer.
      case 'paragraph': {
        const label = labelOf(node)
        const text = content(node)
        if (!label || (!label.text && (text.trim() === '' || styles.headingLevel(node.styleId)))) {
          return text
        }
        return `${label.text || '-'} ${text}`
      }
      default:
        return content(node)
    }
  }

  function content(node: Node): string {
    return (node.children ?? []).map(inline).join('')
  }

  /** Fußnoten zählen in Word für sich; ihre Nummern bleiben offen. */
  function labelOf(paragraph: Node): Label | null {
    const direct = directNumbering(paragraph)
    if (!inNote) {
      const label = styles.nextLabel(paragraph.styleId, direct)
      return label && { ...label, text: cleanText(label.text).trim() }
    }
    return direct.list && direct.list !== '0' ? { level: 0, text: '' } : null
  }

  function oneLine(nodes: Node[]): string {
    return nodes
      .map(inline)
      .join(' ')
      .replace(/\s*[\n\t]\s*/g, ' ')
      .trim()
  }

  /** Beendet die Liste. Fußnoten folgen direkt, damit sie in dieselbe Passage kommen können. */
  function closeBlock(): void {
    if (list.length > 0) blocks.push(list.join('\n'))
    list = []
    // Eine Fußnote kann selbst auf weitere verweisen; jede erscheint nur einmal.
    for (let note = openNotes.shift(); note; note = openNotes.shift()) {
      inNote = true
      const body = oneLine(document.notes.resolve(note.reference)?.body ?? [])
      inNote = false
      if (body) blocks.push(`${note.label}: ${body}`)
    }
  }

  for (const node of document.children ?? []) {
    // Textmarken und Bilder zwischen zwei Listenpunkten trennen die Liste nicht.
    if (!node.children) continue
    const isParagraph = node.type === 'paragraph'
    const heading = isParagraph ? styles.headingLevel(node.styleId) : 0
    const label = isParagraph ? labelOf(node) : null
    if (label && !heading) {
      const text = content(node).trim()
      const line = `${'  '.repeat(label.level)}${label.text || '-'} ${text}`
      if (text) list.push(escapeHeadings(line))
      continue
    }
    closeBlock()
    let text: string
    if (node.type === 'table') text = tableRows(node, oneLine).join('\n')
    else if (heading) text = oneLine([{ ...node, type: 'heading' }])
    else text = escapeHeadings(content(node).trim())
    if (text && heading) {
      blocks.push(['#'.repeat(heading), label?.text, text].filter(Boolean).join(' '))
    } else if (text) {
      blocks.push(text)
    }
    closeBlock()
  }
  closeBlock()
  return blocks.join('\n\n')
}

function directNumbering({ numbering }: Node): DirectNumbering {
  const [list, level] = (numbering?.paragraphStyleId ?? '').split('/')
  return { list: list || undefined, level: level ? Number(level) : undefined }
}

/** Eine Zeile je Tabellenzeile. Verbundene Zellen hinterlassen leere, damit die Spalten stimmen. */
function tableRows(table: Node, cellText: (nodes: Node[]) => string): string[] {
  const lines: string[] = []
  /** Je Spalte: für wie viele weitere Zeilen eine Zelle von oben sie belegt. */
  const covered: number[] = []
  for (const row of table.children ?? []) {
    if (row.type !== 'tableRow') continue
    const cells: string[] = []
    const skipCovered = () => {
      while ((covered[cells.length] ?? 0) > 0) {
        covered[cells.length] = (covered[cells.length] ?? 0) - 1
        cells.push('')
      }
    }
    for (const cell of row.children ?? []) {
      if (cell.type !== 'tableCell') continue
      skipCovered()
      const text = cellText(cell.children ?? []).replaceAll('|', '\\|')
      const width = Math.min(Math.max(cell.colSpan || 1, 1), MAX_COLUMNS)
      for (let i = 0; i < width; i++) {
        covered[cells.length] = (cell.rowSpan ?? 1) - 1
        cells.push(i === 0 ? text : '')
      }
    }
    skipCovered()
    if (cells.some((cell) => cell !== '')) lines.push(`| ${cells.join(' | ')} |`)
  }
  return lines
}

/** Text, der wie eine Überschrift beginnt, bekommt den in Markdown üblichen Schrägstrich. */
function escapeHeadings(text: string): string {
  return text.replace(/^(\s*)(?=#{1,6}(?:\s|$))/gm, '$1\\')
}

/** Zeilenumbrüche im XML sind nur Leerraum. Weiche und geschützte Trennstriche stören die Suche. */
function cleanText(text: string): string {
  return text
    .toWellFormed()
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/gu, ' ')
    .replace(/[\p{Cc}\u00ad]/gu, '')
    .replaceAll('\u2011', '-')
}
