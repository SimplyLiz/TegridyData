/**
 * Lesereihenfolge einer PDF-Seite aus der Lage ihrer Textstücke.
 *
 * Eine PDF kennt weder Zeilen noch Absätze, nur Textstücke mit Position. Ablauf:
 * 1. Stücke gleicher Schreibrichtung bilden eine Gruppe, die größte Gruppe zuerst.
 * 2. Stücke auf gleicher Höhe bilden eine Zeile, unabhängig von der Reihenfolge in der Datei.
 * 3. Liegt zwischen genügend Zeilen ein freier senkrechter Streifen und steht beiderseits
 *    Fließtext, sind es Spalten: erst links, dann rechts. Sonst bleibt die Zeile ganz (Tabelle).
 * 4. Absätze aus Zeilenabstand, Schriftgröße, Einzug und Aufzählungszeichen.
 *
 * Grenzen: Spalten mit weniger als 0,8 Geviert Abstand oder mit kurzen, stichwortartigen Zeilen
 * werden zeilenweise gelesen, ebenso kurze Absätze, die die Datei Zeile für Zeile über beide
 * Spalten zeichnet. Mehrzeilige Zellen einer Tabelle mit kurzen Einträgen mischen sich
 * zeilenweise. Eine Tabelle aus zwei Fließtextspalten, die Zeile für Zeile gezeichnet ist und
 * deren Zellen einzeilig sind, gilt als zweispaltiger Text.
 *
 * Koordinaten in Schreibrichtung gedreht: `a` läuft mit dem Text, `b` von Zeile zu Zeile.
 */
export interface Piece {
  str: string
  /** Platz in der Reihenfolge der Datei, ohne reine Leerzeichenstücke. */
  order: number
  /** pdf.js hat vor diesem Stück einen Zwischenraum erkannt. */
  spaceBefore: boolean
  /** Vor diesem Stück springt die Datei in eine andere Zeile. */
  jumpBefore: boolean
  rtl: boolean
  /** Schreibrichtung in ganzen Grad, unterscheidet Gruppen. */
  angle: number
  a0: number
  a1: number
  /** Grundlinie. */
  b: number
  size: number
}

export interface Line<P extends Piece> {
  pieces: P[]
  /** Vor dieser Zeile beginnt ein neuer Absatz. */
  paragraph: boolean
}

interface Row<P extends Piece> {
  pieces: P[]
  /** Grundlinie und Größe des größten Stücks; Hochgestelltes verschiebt die Zeile nicht. */
  b: number
  size: number
}

const MIN_GUTTER = 0.8
const MAX_EDGES = 40
const MAX_DEPTH = 20
const MAX_TRIMS = 10
const SPACE = 0.12

export function layoutPage<P extends Piece>(pieces: P[]): Line<P>[] {
  const groups = new Map<number, P[]>()
  for (const piece of pieces) {
    const group = groups.get(piece.angle)
    if (group) group.push(piece)
    else groups.set(piece.angle, [piece])
  }
  return [...groups.values()]
    .map((group) => ({ group, chars: sum(group, (p) => p.str.length) }))
    .sort((x, y) => y.chars - x.chars)
    .flatMap(({ group }) => {
      const lines = layoutGroup(group)
      if (lines[0]) lines[0].paragraph = true
      return lines
    })
}

export function needsSpace(left: Piece, right: Piece): boolean {
  if (right.order === left.order + 1 && !right.jumpBefore) return right.spaceBefore
  // Nur hier raten wir selbst: Die Stücke folgen in der Datei nicht aufeinander.
  const gap = right.rtl && left.rtl ? left.a0 - right.a1 : right.a0 - left.a1
  return gap > SPACE * Math.min(left.size, right.size)
}

/** Ein Satz läuft über Spalten- oder Seitenwechsel weiter: dort keinen Absatz erzwingen. */
export function continues(before: Line<Piece>, after: Line<Piece>): boolean {
  return (
    !/[.!?:;]["'”“»)\]]*$/u.test(lineText(before)) &&
    /^\p{Ll}/u.test(lineText(after)) &&
    before.pieces[0]?.angle === after.pieces[0]?.angle &&
    sameSize(mainSize(before.pieces), mainSize(after.pieces))
  )
}

function layoutGroup<P extends Piece>(pieces: P[]): Line<P>[] {
  const em = weightedMedian(pieces)
  const regions = readingOrder(toRows(pieces), em, 0)
  const spacing = typicalSpacing(regions)
  const lines: Line<P>[] = []
  for (const region of regions) {
    const regionLines = toLines(region, spacing)
    const last = lines.at(-1)
    const first = regionLines[0]
    // Nur ein Sprung nach oben ist ein Spaltenwechsel, in dem ein Satz weiterlaufen kann.
    if (last && first) first.paragraph = below(last, first) || !continues(last, first)
    for (const line of regionLines) lines.push(line)
  }
  return lines
}

function below(above: Line<Piece>, line: Line<Piece>): boolean {
  return (line.pieces[0]?.b ?? 0) > (above.pieces[0]?.b ?? 0)
}

function toRows<P extends Piece>(pieces: P[]): Row<P>[] {
  const rows: Row<P>[] = []
  for (const piece of pieces.toSorted((x, y) => x.b - y.b || x.order - y.order)) {
    const row = rows.slice(-3).findLast((r) => onSameLine(r, piece))
    if (!row) {
      rows.push({ pieces: [piece], b: piece.b, size: piece.size })
      continue
    }
    row.pieces.push(piece)
    if (piece.size > row.size) {
      row.b = piece.b
      row.size = piece.size
    }
  }
  rows.sort((x, y) => x.b - y.b)
  return rows
}

/**
 * Vergleicht die Höhe der Großbuchstaben (0,7 Geviert), damit Hoch- und Tiefgestelltes dazugehört.
 * Die Grenze für die Grundlinie hält eine Initiale über drei Zeilen aus den oberen beiden heraus.
 */
function onSameLine(row: { b: number; size: number }, piece: Piece): boolean {
  const small = Math.min(row.size, piece.size)
  const overlap =
    Math.min(row.b, piece.b) - Math.max(row.b - 0.7 * row.size, piece.b - 0.7 * piece.size)
  return overlap >= 0.35 * small && Math.abs(row.b - piece.b) <= 0.8 * small
}

/** Zerlegt Zeilen in Bereiche, die nacheinander gelesen werden. */
function readingOrder<P extends Piece>(rows: Row<P>[], em: number, depth: number): Row<P>[][] {
  const cut = depth < MAX_DEPTH ? findColumns(rows, em) : null
  if (!cut) return rows.length > 0 ? [rows] : []
  const next = (part: Row<P>[]) => readingOrder(part, em, depth + 1)
  return [
    ...next(rows.slice(0, cut.from)),
    ...cut.blocks.flatMap((block) => [...next(block.left), ...next(block.right)]),
    ...next(rows.slice(cut.to)),
  ]
}

interface Columns<P extends Piece> {
  from: number
  to: number
  blocks: { left: Row<P>[]; right: Row<P>[] }[]
}

function findColumns<P extends Piece>(rows: Row<P>[], em: number): Columns<P> | null {
  let best: Columns<P> | null = null
  let bestScore = 0
  const gutter = MIN_GUTTER * em
  for (const edge of leftEdges(rows, em)) {
    const free = (row: Row<P>) =>
      !row.pieces.some((p) => p.a0 < edge - 0.5 && p.a1 > edge - gutter + 0.01)
    let from = 0
    while (from < rows.length) {
      if (!free(rows[from] as Row<P>)) {
        from++
        continue
      }
      let to = from + 1
      // Ein großer Abstand über die ganze Breite trennt Kopf- und Fußzeilen von den Spalten,
      // außer beide Spalten laufen darunter an denselben Kanten weiter.
      while (to < rows.length) {
        const row = rows[to] as Row<P>
        const above = rows[to - 1] as Row<P>
        if (!free(row)) break
        const far = row.b - above.b > 3 * Math.max(em, row.size)
        if (far) {
          if (!inBoth(above, edge) || !inBoth(row, edge)) break
          // Kopfzeile und Titel gehören nicht dazu, die Spalten beginnen mit der ersten Zeile beider.
          while (!inBoth(rows[from] as Row<P>, edge)) from++
        }
        to++
      }
      // Über oder unter den Spalten kann Text stehen, der ebenfalls nicht über den Streifen reicht.
      for (const [start, end] of trimmed(rows, from, to, em)) {
        const run = rows.slice(start, end)
        const left = side(run, (p) => p.a0 < edge - 0.5)
        const right = side(run, (p) => p.a0 >= edge - 0.5)
        const score = Math.min(chars(left), chars(right))
        if (score <= bestScore) continue
        const blocks = columnBlocks(left, right, em)
        if (!blocks) continue
        best = { from: start, to: end, blocks }
        bestScore = score
        break
      }
      from = to
    }
  }
  return best
}

/** Die Zeile hat Text links der Kante und ein Stück, das genau an ihr beginnt. */
function inBoth<P extends Piece>(row: Row<P>, edge: number): boolean {
  return (
    row.pieces.some((p) => p.a0 < edge - 0.5) &&
    row.pieces.some((p) => Math.abs(p.a0 - edge) <= 0.5)
  )
}

/** Der ganze Abschnitt, dann ohne die Absätze am Anfang, dann ohne die am Ende. */
function trimmed<P extends Piece>(
  rows: Row<P>[],
  from: number,
  to: number,
  em: number,
): [number, number][] {
  const breaks: number[] = []
  for (let i = from + 1; i < to; i++) {
    const gap = (rows[i] as Row<P>).b - (rows[i - 1] as Row<P>).b
    if (gap > 1.5 * em) breaks.push(i)
  }
  return [
    [from, to],
    ...breaks.slice(0, MAX_TRIMS).map((i): [number, number] => [i, to]),
    ...breaks
      .slice(-MAX_TRIMS)
      .map((i): [number, number] => [from, i])
      .reverse(),
  ]
}

/** Häufigste linke Kanten, an denen eine rechte Spalte beginnen kann. */
function leftEdges<P extends Piece>(rows: Row<P>[], em: number): number[] {
  const edges = new Map<number, { edge: number; count: number }>()
  for (const row of rows) {
    const sorted = row.pieces.toSorted((x, y) => x.a0 - y.a0)
    let end = Number.NEGATIVE_INFINITY
    for (const piece of sorted) {
      if (piece.a0 - end >= MIN_GUTTER * em) {
        const key = Math.round(piece.a0)
        const known = edges.get(key)
        if (known) {
          known.count++
          known.edge = Math.min(known.edge, piece.a0)
        } else edges.set(key, { edge: piece.a0, count: 1 })
      }
      end = Math.max(end, piece.a1)
    }
  }
  return [...edges.values()]
    .sort((x, y) => y.count - x.count)
    .slice(0, MAX_EDGES)
    .map((e) => e.edge)
}

function side<P extends Piece>(rows: Row<P>[], belongs: (p: P) => boolean): Row<P>[] {
  // Neu in Zeilen gefasst: Die Grundlinien der Spalten müssen nicht übereinstimmen.
  return toRows(rows.flatMap((row) => row.pieces.filter(belongs)))
}

/** null, wenn die beiden Seiten Teile derselben Zeilen sind, also eine Tabelle. */
function columnBlocks<P extends Piece>(
  left: Row<P>[],
  right: Row<P>[],
  em: number,
): Columns<P>['blocks'] | null {
  if (left.length === 0 || right.length === 0) return null
  const whole = [{ left, right }]
  const turns = drawingTurns(left, right)
  const inOrder = turns.length === 1

  // Letzte Seite: Die rechte Spalte hat nur noch ein, zwei Zeilen.
  if (right.length < 3) {
    return inOrder && left.length >= 5 && isProse(left, em) && wordsPerRow(right) >= 3
      ? whole
      : null
  }
  if (left.length < 3) return null
  if (isProse(left, em) && isProse(right, em)) {
    // Wechselt die Datei mehrmals nach je mehreren Zeilen die Seite, sind es Tabellenzellen mit
    // Fließtext: Zelle für Zelle lesen. Wechselt sie in jeder Zeile, sind es Spalten.
    const cells = !inOrder && left.length >= 2 * turns.length
    return cells ? turns : whole
  }
  if (!inOrder) return null
  // Kurze Absätze mit Überschriften: zu viele kurze Zeilen für Fließtext, aber umbrochen.
  if (isWrapped(left, em) && isWrapped(right, em)) return whole
  // Register und lange Listen: Textprogramme zeichnen Tabellen zeilenweise, Spalten nacheinander.
  if (left.length >= 10 && right.length >= 10 && hasWords(left) && hasWords(right)) return whole
  // Nicht auf gleicher Höhe: zwei unabhängige Textblöcke.
  const aligned = left.filter((l) => right.some((r) => Math.abs(l.b - r.b) < 0.1 * em)).length
  return aligned < 0.5 * Math.min(left.length, right.length) ? whole : null
}

/** Abschnitte „erst links, dann rechts“ in der Reihenfolge, in der die Datei sie zeichnet. */
function drawingTurns<P extends Piece>(left: Row<P>[], right: Row<P>[]): Columns<P>['blocks'] {
  const all = [
    ...left.flatMap((r) => r.pieces.map((piece) => ({ piece, isLeft: true }))),
    ...right.flatMap((r) => r.pieces.map((piece) => ({ piece, isLeft: false }))),
  ].sort((x, y) => x.piece.order - y.piece.order)
  const turns: { left: P[]; right: P[] }[] = []
  let wasLeft = false
  for (const { piece, isLeft } of all) {
    if (turns.length === 0 || (isLeft && !wasLeft)) turns.push({ left: [], right: [] })
    const turn = turns.at(-1)
    if (isLeft) turn?.left.push(piece)
    else turn?.right.push(piece)
    wasLeft = isLeft
  }
  return turns
    .map((t) => ({ left: toRows(t.left), right: toRows(t.right) }))
    .sort((x, y) => topOf(x) - topOf(y))
}

function topOf<P extends Piece>(block: { left: Row<P>[]; right: Row<P>[] }): number {
  return Math.min(block.left[0]?.b ?? Infinity, block.right[0]?.b ?? Infinity)
}

/** Fließtext: breite Spalte, mehrere Wörter je Zeile, und die meisten Zeilen füllen sie aus. */
function isProse<P extends Piece>(rows: Row<P>[], em: number): boolean {
  const width = widthOf(rows)
  if (width < 10 * em || wordsPerRow(rows) < 3) return false
  const full = rows.filter((r) => sum(r.pieces, (p) => p.a1 - p.a0) >= 0.7 * width).length
  return full >= 0.5 * rows.length
}

/** Umbrochen ist eine Zeile, in die das erste Wort der nächsten nicht mehr gepasst hätte. */
function isWrapped<P extends Piece>(rows: Row<P>[], em: number): boolean {
  const width = widthOf(rows)
  if (width < 10 * em || wordsPerRow(rows) < 3) return false
  const left = leftOf(rows)
  let pairs = 0
  let wrapped = 0
  for (const [i, next] of rows.slice(1).entries()) {
    const row = rows[i] as Row<P>
    // Überschriften und Absatzenden sagen nichts über den Umbruch.
    if (!sameSize(row.size, next.size) || relativeGap(row, next) > 1.8) continue
    pairs++
    const end = maxOf(row.pieces, (p) => p.a1) - left
    // Die Wortbreite ist nach Zeichen geschätzt, daher die Toleranz.
    if (end + SPACE * row.size + firstWordWidth(next) >= 0.95 * width) wrapped++
  }
  return pairs >= 2 && wrapped >= 0.7 * pairs
}

function firstWordWidth<P extends Piece>(row: Row<P>): number {
  const first = row.pieces.reduce((x, y) => (y.a0 < x.a0 ? y : x))
  const word = first.str.trimStart().split(/\s/u, 1)[0] ?? ''
  return ((first.a1 - first.a0) * word.length) / Math.max(first.str.length, 1)
}

/** Zahlenspalten gehören zu einer Tabelle, auch wenn sie spaltenweise gezeichnet ist. */
function hasWords<P extends Piece>(rows: Row<P>[]): boolean {
  const withWord = rows.filter((r) => r.pieces.some((p) => /\p{L}{2,}/u.test(p.str))).length
  return withWord >= 0.7 * rows.length
}

function wordsPerRow<P extends Piece>(rows: Row<P>[]): number {
  const words = (p: P) => p.str.match(/\p{L}{2,}/gu)?.length ?? 0
  return sum(rows, (r) => sum(r.pieces, words)) / rows.length
}

/**
 * Üblicher Zeilenabstand als Vielfaches der Schriftgröße. Das untere Viertel statt der Mitte,
 * weil sonst auf Seiten aus lauter Einzeilern der Absatzabstand als Zeilenabstand gälte.
 */
function typicalSpacing<P extends Piece>(regions: Row<P>[][]): number {
  const values = regions
    .flatMap((rows) => rows.slice(1).map((row, i) => relativeGap(rows[i] as Row<P>, row)))
    .sort((x, y) => x - y)
  const value = values[Math.floor(values.length / 4)] ?? 1.2
  return Math.min(Math.max(value, 1), 2)
}

function relativeGap(above: { b: number; size: number }, below: { b: number; size: number }) {
  return (below.b - above.b) / Math.max(above.size, below.size)
}

function toLines<P extends Piece>(rows: Row<P>[], spacing: number): Line<P>[] {
  const lines = rows.map((row): Line<P> => ({ pieces: inLine(row.pieces), paragraph: false }))
  const left = leftOf(rows)
  const start = (i: number) => minOf(rows[i]?.pieces ?? [], (p) => p.a0) - left
  for (let i = 1; i < rows.length; i++) {
    const above = rows[i - 1] as Row<P>
    const row = rows[i] as Row<P>
    const aboveLine = lines[i - 1] as Line<P>
    const line = lines[i] as Line<P>
    const gap = relativeGap(above, row)
    const table = isTabular(aboveLine) && isTabular(line)
    const indented =
      start(i - 1) < 0.5 * row.size &&
      start(i) > 0.8 * row.size &&
      start(i) < 4 * row.size &&
      i + 1 < rows.length &&
      start(i + 1) < 0.5 * row.size
    // Hängender Einzug (Literaturverzeichnis): Nach der eingerückten Fortsetzung beginnt ein Eintrag.
    const outdented =
      i > 1 &&
      !aboveLine.paragraph &&
      start(i - 1) > 0.8 * row.size &&
      start(i - 1) < 4 * row.size &&
      start(i) < 0.5 * row.size
    line.paragraph =
      gap > (table ? Math.max(3, spacing * 1.3) : spacing * 1.3) ||
      !sameSize(mainSize(above.pieces), mainSize(row.pieces)) ||
      (!table && (indented || outdented || startsListItem(aboveLine, line)))
  }
  return lines
}

function inLine<P extends Piece>(pieces: P[]): P[] {
  const rtl = 2 * sum(pieces, (p) => (p.rtl ? p.str.length : 0)) > sum(pieces, (p) => p.str.length)
  return pieces.toSorted((x, y) => (rtl ? y.a1 - x.a1 : x.a0 - y.a0) || x.order - y.order)
}

const BULLET = /^[•▪◦‣●○■□]/u
const MARKER = /^(?:[-–—*]|\[\d{1,3}\]|\(?(?:\d{1,3}|\p{L})[.)])(?:\s|$)/u

function startsListItem(above: Line<Piece>, line: Line<Piece>): boolean {
  const text = lineText(line)
  if (BULLET.test(text)) return true
  // „am / 3. Mai“ ist kein Listenpunkt: Davor muss ein Satz oder ein Listenpunkt stehen.
  const before = lineText(above)
  return MARKER.test(text) && (/[.!?:;,]$/u.test(before) || MARKER.test(before))
}

/** Mindestens zwei Zellen. Ein Aufzählungszeichen mit Abstand ist keine Zelle. */
function isTabular(line: Line<Piece>): boolean {
  const cells: string[] = []
  let end = Number.NEGATIVE_INFINITY
  for (const piece of line.pieces) {
    if (piece.a0 - end > piece.size) cells.push(piece.str)
    end = Math.max(end, piece.a1)
  }
  const first = cells[0] ?? ''
  const marker = BULLET.test(first) || MARKER.test(first)
  return cells.length >= (marker ? 3 : 2)
}

function lineText(line: Line<Piece>): string {
  return line.pieces
    .map((p, i) => (i > 0 && needsSpace(line.pieces[i - 1] as Piece, p) ? ' ' : '') + p.str)
    .join('')
}

function sameSize(x: number, y: number): boolean {
  return Math.max(x, y) <= 1.12 * Math.min(x, y)
}

/** Schriftgröße, in der die meisten Zeichen stehen. */
function mainSize(pieces: Piece[]): number {
  return weightedMedian(pieces)
}

function weightedMedian(pieces: Piece[]): number {
  const half = sum(pieces, (p) => p.str.length) / 2
  let seen = 0
  for (const piece of pieces.toSorted((x, y) => x.size - y.size)) {
    seen += piece.str.length
    if (seen >= half) return piece.size
  }
  return 1
}

function widthOf<P extends Piece>(rows: Row<P>[]): number {
  return maxOf(rows, (r) => maxOf(r.pieces, (p) => p.a1)) - leftOf(rows)
}

function leftOf<P extends Piece>(rows: Row<P>[]): number {
  return minOf(rows, (r) => minOf(r.pieces, (p) => p.a0))
}

function chars<P extends Piece>(rows: Row<P>[]): number {
  return sum(rows, (r) => sum(r.pieces, (p) => p.str.length))
}

// Ohne Math.min(...liste): Eine Seite kann mehr Stücke haben, als Argumente erlaubt sind.
function sum<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((total, item) => total + value(item), 0)
}

function minOf<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((least, item) => Math.min(least, value(item)), Infinity)
}

function maxOf<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((most, item) => Math.max(most, value(item)), -Infinity)
}
