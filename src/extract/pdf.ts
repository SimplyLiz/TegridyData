import { dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
  type PDFDocumentProxy,
  type PDFPageProxy,
  VerbosityLevel,
  version,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { TextItem, TextStyle } from 'pdfjs-dist/types/src/display/api.js'
import type { PageSize, TextBox } from '../shared/api.ts'
import { ExtractError, type ExtractedText, type Extractor } from './extract.ts'
import { continues, type Line, layoutPage, needsSpace, type Piece } from './pdf-layout.ts'

export const MAX_PAGES = 300

/** Erhöhen, sobald sich Text oder Rechtecke bei gleicher pdf.js-Version ändern. */
const FORMAT_VERSION = 1

const PDFJS_DIR = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')))

type Box = Pick<TextBox, 'x' | 'y' | 'width' | 'height'>
type BoxedPiece = Piece & { box: Box }
type Matrix = readonly [number, number, number, number, number, number]

export const pdfExtractor: Extractor = {
  kind: 'pdf',
  parser: `pdfjs-${version}/everlast-${FORMAT_VERSION}`,
  extract,
}

async function extract(bytes: Uint8Array): Promise<ExtractedText> {
  const task = getDocument({
    // Kopie: pdf.js übernimmt den Puffer und lehnt Buffer ab.
    data: new Uint8Array(bytes),
    // Die Datei ist fremder Inhalt. pdf.js 6 wertet kein eval mehr aus, und Skripte aus der Datei
    // liefen nur über den getrennten Sandbox-Build, den wir nicht laden. Nachgeladen wird nur aus
    // dem Paketordner: Zeichentabellen für ostasiatische Schriften und Ersatzschriften.
    cMapUrl: `${PDFJS_DIR}${sep}cmaps/`,
    standardFontDataUrl: `${PDFJS_DIR}${sep}standard_fonts/`,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    enableXfa: false,
    verbosity: VerbosityLevel.ERRORS,
  })
  try {
    const document = await task.promise
    if (document.numPages > MAX_PAGES) {
      throw new ExtractError(
        `Die PDF hat ${document.numPages} Seiten. Erlaubt sind höchstens ${MAX_PAGES}.`,
      )
    }
    return await extractPages(document)
  } catch (error) {
    throw readable(error)
  } finally {
    await task.destroy()
  }
}

async function extractPages(document: PDFDocumentProxy): Promise<ExtractedText> {
  const pages: PageSize[] = []
  const pageLines: Line<BoxedPiece>[][] = []
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number)
    const { width, height } = page.getViewport({ scale: 1 })
    pages.push({ width, height })
    pageLines.push(layoutPage(await readPieces(page)))
    page.cleanup()
  }
  const pagesWithoutText = checkForScan(pageLines, pages)
  return { ...compose(pageLines), pages, pagesWithoutText }
}

function compose(pageLines: Line<BoxedPiece>[][]): Pick<ExtractedText, 'text' | 'boxes'> {
  const parts: string[] = []
  const boxes: TextBox[] = []
  let length = 0
  const append = (part: string) => {
    parts.push(part)
    length += part.length
  }
  let previous: Line<BoxedPiece> | null = null
  for (const [index, lines] of pageLines.entries()) {
    for (const [i, line] of lines.entries()) {
      if (previous) {
        const paragraph = i === 0 ? !continues(previous, line) : line.paragraph
        append(paragraph ? '\n\n' : '\n')
      }
      let left: BoxedPiece | null = null
      for (const piece of line.pieces) {
        if (left && needsSpace(left, piece)) append(' ')
        const start = length
        append(piece.str)
        boxes.push({ page: index + 1, start, end: length, ...piece.box })
        left = piece
      }
      previous = line
    }
  }
  return { text: parts.join(''), boxes }
}

async function readPieces(page: PDFPageProxy): Promise<BoxedPiece[]> {
  const viewport = page.getViewport({ scale: 1 })
  const { items, styles } = await page.getTextContent()
  const pieces: BoxedPiece[] = []
  let space = false
  let jump = false
  for (const item of items) {
    if (!('str' in item)) continue
    const str = cleanText(item.str)
    const trimmed = str.trim()
    const place =
      trimmed === ''
        ? null
        : locate(item, styles[item.fontName], viewport.transform as unknown as Matrix, viewport)
    if (place) {
      pieces.push({
        ...place,
        str: trimmed,
        order: pieces.length,
        spaceBefore: space || /^\s/u.test(str),
        jumpBefore: jump,
        rtl: item.dir === 'rtl',
      })
      space = /\s$/u.test(str)
      jump = false
    } else {
      space ||= str !== ''
    }
    jump ||= item.hasEOL
  }
  return withoutDoubles(pieces)
}

/** Steuerzeichen und halbe Ersatzpaare überstehen weder SQLite noch UTF-8 unverändert. */
function cleanText(str: string): string {
  return str
    .toWellFormed()
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]/gu, ' ')
    .replace(/\p{Cc}/gu, '')
}

/**
 * Rechteck auf der Seite und Lage in Schreibrichtung. Die Matrix des Stücks steht im
 * Koordinatensystem der PDF; die des Viewports rechnet Drehung, CropBox und UserUnit ein.
 * null bei unsichtbar kleinem oder nicht darstellbarem Text.
 */
function locate(
  item: TextItem,
  style: TextStyle | undefined,
  view: Matrix,
  page: PageSize,
): (Pick<Piece, 'angle' | 'a0' | 'a1' | 'b' | 'size'> & { box: Box }) | null {
  const [a, b, c, d, e, f] = multiply(view, item.transform as unknown as Matrix)
  const scale = Math.hypot(view[0], view[1])
  const alongLength = Math.hypot(a, b)
  const upLength = Math.hypot(c, d)
  if (!(alongLength > 0 && upLength > 0 && Number.isFinite(e + f + alongLength + upLength))) {
    return null
  }
  // Einheitsvektoren auf der Seite: in Schreibrichtung und nach oben zur Oberlänge.
  const along = { x: a / alongLength, y: b / alongLength }
  const up = { x: c / upLength, y: d / upLength }
  const vertical = style?.vertical === true
  const width = item.width * scale
  const height = item.height * scale
  const { ascent, descent } = fontExtent(style)

  // Senkrechte Schrift: Ursprung ist oben in der Mitte des ersten Zeichens.
  const [s0, s1] = vertical ? [-width / 2, width / 2] : [0, width]
  const [t0, t1] = vertical ? [-height, 0] : [descent * height, ascent * height]
  const corners = [s0, s1].flatMap((s) =>
    [t0, t1].map((t) => ({ x: e + s * along.x + t * up.x, y: f + s * along.y + t * up.y })),
  )
  const box = bounds(corners, page)
  if (!box) return null

  const text = vertical ? { x: -up.x, y: -up.y } : along
  // Nächste Zeile: senkrecht zur Schreibrichtung, vom Oberrand weg; senkrechte Schrift nach links.
  const away = vertical ? along : up
  const turn = text.x * away.y - text.y * away.x > 0 ? -1 : 1
  const down = { x: -text.y * turn, y: text.x * turn }
  const a0 = e * text.x + f * text.y
  return {
    box,
    angle: (Math.round((Math.atan2(text.y, text.x) * 180) / Math.PI) + 360) % 360,
    a0,
    a1: a0 + (vertical ? height : width),
    b: e * down.x + f * down.y,
    size: vertical ? width : height,
  }
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** Ober- und Unterlänge als Anteil der Schriftgröße. Viele Dateien nennen 0 oder Unsinn. */
function fontExtent(style: TextStyle | undefined): { ascent: number; descent: number } {
  const ascent = style?.ascent ?? 0
  const descent = -Math.abs(style?.descent ?? 0)
  return {
    ascent: ascent >= 0.5 && ascent <= 1.3 ? ascent : 0.8,
    descent: descent < 0 && descent >= -0.6 ? descent : -0.2,
  }
}

/** Achsenparalleles Rechteck um die Ecken, auf die Seite beschnitten. */
function bounds(corners: { x: number; y: number }[], page: PageSize): Box | null {
  const within = (value: number, max: number) => Math.min(Math.max(value, 0), max)
  const xs = corners.map((c) => within(c.x, page.width))
  const ys = corners.map((c) => within(c.y, page.height))
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  const box = { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
  return Object.values(box).every(Number.isFinite) ? box : null
}

/** Schatten und künstlicher Fettdruck zeichnen denselben Text zweimal fast an dieselbe Stelle. */
function withoutDoubles(pieces: BoxedPiece[]): BoxedPiece[] {
  const seen = new Map<string, BoxedPiece[]>()
  return pieces.filter((piece) => {
    const near = (other: BoxedPiece) =>
      other.angle === piece.angle &&
      Math.abs(other.a0 - piece.a0) < 0.1 * piece.size &&
      Math.abs(other.b - piece.b) < 0.1 * piece.size
    const same = seen.get(piece.str)
    if (same?.slice(-50).some(near)) return false
    if (same) same.push(piece)
    else seen.set(piece.str, [piece])
    return true
  })
}

/**
 * Ein Scan ohne Texterkennung darf nicht als gelesen gelten. Regel: Mindestens die Hälfte der
 * Seiten muss eigenen Text haben; so bleiben leere Rückseiten erlaubt. Kurzer Text am oberen oder
 * unteren Rand, der schon auf einer früheren Seite stand (Seitenzahl, Stempel der Scan-App), zählt
 * nicht als eigener. Ergebnis: die Seiten ohne eigenen Text.
 */
function checkForScan(pageLines: Line<BoxedPiece>[][], pages: PageSize[]): number[] {
  const known = new Set<string>()
  const without: number[] = []
  for (const [index, lines] of pageLines.entries()) {
    const height = pages[index]?.height ?? 0
    const texts = lines.map((line) => ({
      text: line.pieces.map((p) => p.str.replace(/\d+/gu, '#')).join(' '),
      atEdge: line.pieces.every(
        ({ box }) => box.y + box.height < 0.12 * height || box.y > 0.88 * height,
      ),
    }))
    const length = texts.reduce((total, { text }) => total + text.length, 0)
    if (length < 100 && texts.every((t) => t.atEdge && known.has(t.text))) without.push(index + 1)
    for (const { text } of texts) known.add(text)
  }
  const readable = pageLines.length - without.length
  if (readable === 0) {
    throw new ExtractError(
      'Die PDF enthält keinen Text, vermutlich ist sie ein Scan. Bitte eine Fassung mit Texterkennung (OCR) hochladen.',
    )
  }
  if (readable * 2 < pageLines.length) {
    throw new ExtractError(
      `Nur ${readable} von ${pageLines.length} Seiten der PDF enthalten lesbaren Text, der Rest ist vermutlich gescannt. Bitte eine Fassung mit Texterkennung (OCR) hochladen.`,
    )
  }
  return without
}

function readable(error: unknown): unknown {
  if (error instanceof PasswordException) {
    return new ExtractError(
      'Die PDF ist mit einem Passwort geschützt. Bitte eine ungeschützte Fassung hochladen.',
      { cause: error },
    )
  }
  if (error instanceof InvalidPDFException || isFormatError(error)) {
    return new ExtractError('Die PDF ist beschädigt oder keine PDF-Datei.', { cause: error })
  }
  return error
}

/** Schäden an einzelnen Seiten meldet pdf.js als unbekannten Fehler, der echte Name steht im Text. */
function isFormatError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'UnknownErrorException' &&
    'details' in error &&
    /^(FormatError|XRefEntryException|XRefParseException)\b/.test(String(error.details))
  )
}
