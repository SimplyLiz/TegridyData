import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { splitPassages } from '../passages/split.ts'
import type { TextBox } from '../shared/api.ts'
import { ExtractError, type ExtractedText } from './extract.ts'
import { MAX_PAGES, pdfExtractor } from './pdf.ts'
import { at, buildPdf, column, type FixturePage, PAGE, SPECIAL } from './pdf-fixture.ts'

const opened = vi.hoisted(() => [] as { destroyed: boolean }[])
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', async (original) => {
  const pdfjs = await original<typeof import('pdfjs-dist/legacy/build/pdf.mjs')>()
  return {
    ...pdfjs,
    getDocument: (source: Parameters<typeof pdfjs.getDocument>[0]) => {
      const task = pdfjs.getDocument(source)
      opened.push(task)
      return task
    },
  }
})

afterEach(() => {
  // Gilt nach jedem Test, auch nach abgelehnten Dateien.
  expect(opened.filter((task) => !task.destroyed)).toEqual([])
  opened.length = 0
  vi.restoreAllMocks()
})

const extract = (pages: FixturePage[]) => pdfExtractor.extract(buildPdf(pages))
const extractPage = (content: string, page: Omit<FixturePage, 'content'> = {}) =>
  extract([{ content, ...page }])

function boxOf(result: ExtractedText, text: string): TextBox {
  const box = result.boxes.find((b) => result.text.slice(b.start, b.end) === text)
  if (!box) throw new Error(`Kein Rechteck für „${text}“ in ${JSON.stringify(result.text)}`)
  return box
}

function expectInvariants({ text, boxes, pages }: ExtractedText): void {
  let end = 0
  let page = 1
  for (const box of boxes) {
    expect(box.start).toBeGreaterThanOrEqual(end)
    expect(box.end).toBeGreaterThan(box.start)
    // Ohne Rechteck sind nur eingefügte Trennzeichen.
    expect(text.slice(end, box.start)).toMatch(box.start === 0 ? /^$/ : /^( |\n|\n\n)?$/)
    expect(text.slice(box.start, box.end)).toMatch(/^\S(.*\S)?$/su)
    expect(box.page).toBeGreaterThanOrEqual(page)
    const size = pages[box.page - 1]
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual((size?.width ?? 0) + 1e-6)
    expect(box.y + box.height).toBeLessThanOrEqual((size?.height ?? 0) + 1e-6)
    end = box.end
    page = box.page
  }
  expect(end).toBe(text.length)
  expect(text.isWellFormed()).toBe(true)
}

/** „Hallo“ in Helvetica 20: (722 + 556 + 222 + 222 + 556) / 1000 * 20 */
const HALLO_WIDTH = 45.56

describe('Rechtecke', () => {
  it('liegen mit Ursprung oben links um den Text', async () => {
    const result = await extractPage(at(100, 700, 'Hallo', 20))
    expect(result.pages).toEqual([PAGE])
    const box = boxOf(result, 'Hallo')
    expect(box.page).toBe(1)
    expect(box.x).toBeCloseTo(100)
    expect(box.width).toBeCloseTo(HALLO_WIDTH)
    // Grundlinie 100 unter dem oberen Rand, Großbuchstaben 14 hoch.
    expect(box.y).toBeGreaterThan(75)
    expect(box.y).toBeLessThan(86)
    expect(box.y + box.height).toBeGreaterThan(102)
    expect(box.y + box.height).toBeLessThan(110)
  })

  it('folgen der Drehung der Seite', async () => {
    const turned = async (rotate: number) => {
      const result = await extractPage(at(100, 700, 'Hallo', 20), { rotate })
      return { size: result.pages[0], box: boxOf(result, 'Hallo') }
    }
    const right = await turned(90)
    expect(right.size).toEqual({ width: 800, height: 600 })
    expect(right.box.y).toBeCloseTo(100)
    expect(right.box.height).toBeCloseTo(HALLO_WIDTH)
    expect(right.box.x).toBeLessThan(700)
    expect(right.box.x + right.box.width).toBeGreaterThan(714)

    const half = await turned(180)
    expect(half.size).toEqual(PAGE)
    expect(half.box.x + half.box.width).toBeCloseTo(500)
    expect(half.box.y).toBeLessThan(700)
    expect(half.box.y + half.box.height).toBeGreaterThan(714)

    const left = await turned(270)
    expect(left.box.y + left.box.height).toBeCloseTo(500)
    expect(left.box.x).toBeLessThan(86)
    expect(left.box.x + left.box.width).toBeGreaterThan(100)
  })

  it('rechnen den Versatz der CropBox und die UserUnit ein', async () => {
    const crop = await extractPage(at(100, 600, 'Hallo', 20), { cropBox: [50, 50, 450, 650] })
    expect(crop.pages).toEqual([{ width: 400, height: 600 }])
    expect(boxOf(crop, 'Hallo').x).toBeCloseTo(50)
    expect(boxOf(crop, 'Hallo').y).toBeLessThan(50)
    expect(boxOf(crop, 'Hallo').y).toBeGreaterThan(25)

    const unit = await extractPage(at(100, 700, 'Hallo', 20), { userUnit: 2 })
    expect(unit.pages).toEqual([{ width: 1200, height: 1600 }])
    expect(boxOf(unit, 'Hallo').x).toBeCloseTo(200)
    expect(boxOf(unit, 'Hallo').width).toBeCloseTo(2 * HALLO_WIDTH)
  })

  it('umschließen gedrehten Text, der nicht in die Zeilen gerät', async () => {
    const result = await extractPage(
      `${at(100, 700, 'Erste Zeile')}BT /F1 20 Tf 0 1 -1 0 300 690 Tm (Hallo) Tj ET\n${at(100, 688, 'zweite Zeile')}`,
    )
    expect(result.text).toBe('Erste Zeile\nzweite Zeile\n\nHallo')
    const box = boxOf(result, 'Hallo')
    expect(box.height).toBeCloseTo(HALLO_WIDTH)
    expect(box.y + box.height).toBeCloseTo(110)
    expect(box.x).toBeLessThan(286)
    expect(box.x + box.width).toBeGreaterThan(300)
  })

  it('liest eine Seite, die nur über gedrehten Text aufrecht steht', async () => {
    const turned = (x: number, text: string) =>
      `BT /F1 10 Tf 0 1 -1 0 ${x} 100 Tm (${text}) Tj ET\n`
    const result = await extractPage(turned(100, 'oben') + turned(112, 'unten'), { rotate: 90 })
    expect(result.text).toBe('oben\nunten')
    expect(boxOf(result, 'oben').y).toBeLessThan(boxOf(result, 'unten').y)
  })
})

describe('Zeichen', () => {
  it('behält Umlaute und löst Ligaturen auf', async () => {
    const result = await extractPage(
      at(50, 700, 'Größe, Übermaß und Ähre') +
        at(50, 688, SPECIAL.ligature + SPECIAL.twoLetters, 10, 'F2'),
    )
    expect(result.text).toBe('Größe, Übermaß und Ähre\nfiff')
  })

  it('zählt Zeichen außerhalb der BMP als zwei Einheiten', async () => {
    const result = await extractPage(at(50, 700, SPECIAL.emoji, 10, 'F2') + at(70, 700, 'danach'))
    expect(result.text).toBe('😀 danach')
    expect(boxOf(result, '😀')).toMatchObject({ start: 0, end: 2 })
    expect(boxOf(result, 'danach')).toMatchObject({ start: 3, end: 9 })
  })

  it('ersetzt halbe Ersatzpaare, die UTF-8 nicht überstehen', async () => {
    const result = await extractPage(
      at(50, 700, `${SPECIAL.halfPair}`, 10, 'F2') + at(50, 600, 'Text'),
    )
    expectInvariants(result)
  })

  it('setzt Leerzeichen nach Abstand, ohne Wörter zu zerreißen', async () => {
    const kerned = 'BT /F1 10 Tf 1 0 0 1 50 700 Tm [(Ver) 40 (trag) -300 (gilt) -20 (.)] TJ ET\n'
    expect((await extractPage(kerned)).text).toBe('Vertrag gilt.')
    // In umgekehrter Reihenfolge gezeichnet: „Ver“ ist 14,45 breit.
    const reversed = at(64.6, 700, 'trag') + at(50, 700, 'Ver') + at(90, 700, 'gilt')
    expect((await extractPage(reversed)).text).toBe('Vertrag gilt')
  })

  it('liest doppelt gezeichneten Text einmal', async () => {
    const result = await extractPage(at(50, 700, 'Fett') + at(50.3, 700, 'Fett'))
    expect(result.text).toBe('Fett')
  })
})

const LEFT = [
  'Die Mieterin zahlt die Miete jeweils',
  'bis zum dritten Werktag des Monats.',
  'Die Kaution wird in drei gleichen',
  'Raten gezahlt und verzinslich ange-',
  'legt, getrennt vom Vermögen.',
]
const RIGHT = [
  'Der Vermieter hält das Gebäude und',
  'die Heizung in gutem Zustand. Alle',
  'Schäden sind sofort zu melden, auch',
  'wenn sie gering sind oder nur das',
  'Treppenhaus betreffen.',
]

describe('Lesereihenfolge', () => {
  it('lässt die Silbentrennung am Zeilenende stehen', async () => {
    const result = await extractPage(
      column(50, 700, ['Die Kündigungs-', 'frist beträgt drei Monate.']),
    )
    expect(result.text).toBe('Die Kündigungs-\nfrist beträgt drei Monate.')
  })

  it('erkennt Absätze an Abstand, Einzug und Schriftgröße', async () => {
    const text = (lines: [number, number, string, number?][]) =>
      extractPage(lines.map(([x, y, str, size]) => at(x, y, str, size)).join('')).then(
        (r) => r.text,
      )
    expect(
      await text([
        [50, 700, 'Überschrift', 14],
        [50, 684, 'Erster Absatz, Zeile eins'],
        [50, 672, 'und Zeile zwei.'],
        [50, 652, 'Zweiter Absatz.'],
      ]),
    ).toBe('Überschrift\n\nErster Absatz, Zeile eins\nund Zeile zwei.\n\nZweiter Absatz.')
    expect(
      await text([
        [50, 700, 'Der erste Absatz beginnt am Rand'],
        [50, 688, 'und endet hier.'],
        [62, 676, 'Der zweite ist eingerückt'],
        [50, 664, 'und läuft am Rand weiter.'],
      ]),
    ).toBe(
      'Der erste Absatz beginnt am Rand\nund endet hier.\n\nDer zweite ist eingerückt\nund läuft am Rand weiter.',
    )
  })

  it('macht aus einer vollen Seite mehrere Passagen', async () => {
    const lines = Array.from({ length: 48 }, (_, i) =>
      at(
        50,
        750 - i * 12 - Math.floor(i / 6) * 8,
        `Zeile ${i} mit etwas Text, damit sie lang genug wird.`,
      ),
    )
    const result = await extractPage(lines.join(''))
    expect(result.text.split('\n\n')).toHaveLength(8)
    expect(splitPassages(result.text).length).toBeGreaterThan(2)
  })

  it('liest zwei Spalten nacheinander, auch wenn die Datei sie zeilenweise zeichnet', async () => {
    const title = at(50, 720, 'Ein Titel, der sich über beide Spalten der ganzen Seite zieht', 14)
    const expected = /^Ein Titel.*\n\nDie Mieterin.*Vermögen\.\n\nDer Vermieter.*betreffen\.$/s
    const inOrder = title + column(50, 690, LEFT) + column(250, 690, RIGHT)
    expect((await extractPage(inOrder)).text).toMatch(expected)
    const shifted = title + column(50, 690, LEFT) + column(250, 685, RIGHT)
    expect((await extractPage(shifted)).text).toMatch(expected)
    const interleaved = LEFT.map(
      (line, i) => at(50, 690 - i * 12, line) + at(250, 690 - i * 12, RIGHT[i] ?? ''),
    )
    expect((await extractPage(title + interleaved.join(''))).text).toMatch(expected)
  })

  describe('kurze Paragrafen mit Überschriften in zwei Spalten', () => {
    const sections = [
      {
        x: 50,
        y: 690,
        head: '1 Testumgebung',
        body: [
          'In der Testumgebung gilt: Die',
          'Aufbewahrungsfrist beträgt 30 Tage. Der',
          'Export ist auf JSON beschränkt.',
        ],
      },
      {
        x: 50,
        y: 570,
        head: '2 Kennungen',
        body: [
          'Die Kennung lautet 007. Der Grenzwert',
          'für den Speicher beträgt 256 MiB in der',
          'Nacht.',
        ],
      },
      {
        x: 300,
        y: 690,
        head: '3 Produktivumgebung',
        body: [
          'In der Produktivumgebung gilt: Die',
          'Aufbewahrungsfrist beträgt 90 Tage. Der',
          'Export ist in JSON und CSV möglich.',
        ],
      },
      {
        x: 300,
        y: 570,
        head: '4 Betrieb',
        body: ['Der Grenzwert für den Speicher beträgt', '512 MiB.'],
      },
    ]
    const draw = (order: number[]) =>
      at(50, 770, 'NOVARA') +
      at(450, 770, 'Dezember 2026', 8) +
      at(50, 725, 'Betriebshandbuch', 20) +
      order
        .map((i) => sections[i] as (typeof sections)[number])
        .map((s) => at(s.x, s.y, s.head, 12) + column(s.x, s.y - 26, s.body, 15))
        .join('') +
      at(50, 40, 'Fiktive Unterlage', 8) +
      at(530, 40, '1/3', 8)
    const block = (i: number) => {
      const s = sections[i] as (typeof sections)[number]
      return `${s.head}\n\n${s.body.join('\n')}`
    }

    it('liest sie spaltenweise, auch über große Lücken hinweg', async () => {
      const { text } = await extractPage(draw([0, 1, 2, 3]))
      expect(text).toBe(
        [
          'NOVARA Dezember 2026',
          'Betriebshandbuch',
          ...[0, 1, 2, 3].map(block),
          'Fiktive Unterlage 1/3',
        ].join('\n\n'),
      )
    })

    it('mischt ihre Zeilen nicht, wenn die Datei sie abschnittsweise zeichnet', async () => {
      const { text } = await extractPage(draw([0, 2, 1, 3]))
      for (const i of sections.keys()) expect(text).toContain(block(i))
    })
  })

  it('hält spaltenweise gezeichnete Tabellen mit mehreren Wörtern je Zelle zusammen', async () => {
    const left = [
      'Prüfung der gesamten Heizung im Keller',
      'Wartung der Lüftung',
      'Tausch der Filter',
      'Pumpe im Hof',
    ]
    const right = [
      'einmal im Jahr durch die beauftragte Firma',
      'alle zwei Jahre',
      'im Mai durch uns',
      'nur bei Bedarf',
    ]
    const { text } = await extractPage(column(50, 700, left, 14) + column(300, 700, right, 14))
    expect(text).toBe(left.map((cell, i) => `${cell} ${right[i]}`).join('\n'))
  })

  it('führt einen Satz über den Spaltenwechsel ohne Absatz weiter', async () => {
    const left = [...LEFT.slice(0, 4), 'legt. Darüber erhält die Mieterin']
    const right = ['eine Bescheinigung des Vermieters.', ...RIGHT]
    const result = await extractPage(column(50, 690, left) + column(250, 690, right))
    expect(result.text).toContain('die Mieterin\neine Bescheinigung')
  })

  it('hält Tabellenzeilen zusammen, gleich in welcher Reihenfolge gezeichnet', async () => {
    const cells = [
      ['Gebäude', 'Fläche', 'Verlust'],
      ['Rathaus', '1.200', '14,5'],
      ['Schule', '3.400', '22,1'],
      ['Bücherei', '800', '9,7'],
    ]
    const drawn = cells.flatMap((row, r) =>
      row.map((cell, c) => ({ r, c, pdf: at(50 + c * 120, 700 - r * 18, cell) })),
    )
    const expected = cells.map((row) => row.join(' ')).join('\n')
    const byRow = await extractPage(drawn.map((d) => d.pdf).join(''))
    expect(byRow.text).toBe(expected)
    const byColumn = drawn.toSorted((x, y) => x.c - y.c || x.r - y.r)
    expect((await extractPage(byColumn.map((d) => d.pdf).join(''))).text).toBe(expected)
    expect(boxOf(byRow, '22,1').x).toBeCloseTo(290)
  })

  it('reiht Seiten aneinander und nummeriert leere mit', async () => {
    const result = await extract([
      { content: at(50, 700, 'Erste Seite.') },
      { content: '' },
      { content: at(50, 700, 'Dritte Seite.') },
    ])
    expect(result.text).toBe('Erste Seite.\n\nDritte Seite.')
    expect(result.pages).toHaveLength(3)
    expect(boxOf(result, 'Dritte Seite.').page).toBe(3)
  })
})

describe('Ablehnung', () => {
  const rejected = async (bytes: Uint8Array) => {
    const error = await pdfExtractor.extract(bytes).then(
      () => null,
      (reason: unknown) => reason,
    )
    expect(error).toBeInstanceOf(ExtractError)
    return (error as ExtractError).message
  }

  it('erkennt verschlüsselte Dateien', async () => {
    const bytes = buildPdf([{ content: at(50, 700, 'geheim') }], { encrypted: true })
    expect(await rejected(bytes)).toContain('Passwort')
  })

  it('erkennt beschädigte Dateien', async () => {
    const garbage = new TextEncoder().encode('Das ist keine PDF.')
    expect(await rejected(garbage)).toContain('beschädigt')
    expect(await rejected(new Uint8Array())).toContain('beschädigt')
    const intact = buildPdf([{ content: at(50, 700, 'Text') }])
    expect(await rejected(intact.slice(0, 60))).toContain('beschädigt')
    const noPage = Buffer.from(intact).toString('latin1').replace('/Kids [6 0 R]', '/Kids [9 0 R]')
    expect(await rejected(Buffer.from(noPage, 'latin1'))).toContain('beschädigt')
  })

  it('erkennt Scans ganz ohne Text', async () => {
    const image = 'q 600 0 0 800 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID x EI Q\n'
    expect(await rejected(buildPdf([{ content: image }]))).toContain('Scan')
  })

  it('erkennt Scans, bei denen nur wenige Seiten Text haben', async () => {
    const cover = { content: at(50, 700, 'Deckblatt') }
    expect(await rejected(buildPdf([cover, { content: '' }, { content: '' }]))).toContain('1 von 3')
    expect((await extract([cover, { content: '' }])).pagesWithoutText).toEqual([2])
    // Stempel der Scan-App und Seitenzahl sind kein Inhalt.
    const stamped = [1, 2, 3].map((n) => ({ content: at(50, 20, `Gescannt mit App, Seite ${n}`) }))
    expect(await rejected(buildPdf(stamped))).toContain('1 von 3')
    const short = [1, 2, 3].map((n) => ({ content: at(50, 600, `Rechnung ${n}`) }))
    expect((await extract(short)).pagesWithoutText).toEqual([])
  })

  it('nimmt höchstens 300 Seiten', async () => {
    const pages = (count: number) =>
      buildPdf(
        Array.from({ length: count }, (_, i) => ({
          content: at(50, 700, `Blatt ${'a'.repeat(i + 1)}`),
        })),
      )
    expect(await rejected(pages(MAX_PAGES + 1))).toContain('301 Seiten')
    expect((await pdfExtractor.extract(pages(MAX_PAGES))).pages).toHaveLength(MAX_PAGES)
  })
})

describe('Fremder Inhalt', () => {
  it('führt nichts aus, lädt nichts nach und lässt die Bytes unverändert', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch')
    const bytes = Buffer.from(
      buildPdf([{ content: at(50, 700, 'harmlos') }], {
        catalog: '/OpenAction << /S /JavaScript /JS (globalThis.ausgefuehrt = true) >>',
      }),
    )
    const before = Buffer.from(bytes)
    expect((await pdfExtractor.extract(bytes)).text).toBe('harmlos')
    expect(bytes.equals(before)).toBe(true)
    expect(fetched).not.toHaveBeenCalled()
    expect(globalThis).not.toHaveProperty('ausgefuehrt')
  })

  it('nennt pdf.js-Version und Formatversion', () => {
    expect(pdfExtractor.parser).toMatch(/^pdfjs-6\.\d+\.\d+\/ancs-\d+$/)
  })
})

it('hält die Invarianten bei beliebig verteiltem Text', async () => {
  const word = fc.constantFrom(
    'Größe',
    'und',
    '1.200',
    'a-',
    '•',
    'Der lange Satz geht weiter',
    ' x ',
    '# ab',
  )
  const piece = fc.record({
    word,
    x: fc.integer({ min: -20, max: 620 }),
    y: fc.integer({ min: -20, max: 820 }),
    size: fc.constantFrom(6, 10, 10, 10, 24),
    angle: fc.constantFrom(0, 0, 0, 0, 90, 180, 33),
  })
  const page = fc.record({
    pieces: fc.array(piece, { maxLength: 40 }),
    rotate: fc.constantFrom(0, 90, 180, 270),
    cropBox: fc.constantFrom<number[]>([0, 0, 600, 800], [40, 30, 500, 700]),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(page, { minLength: 1, maxLength: 3 }), async (pages) => {
      const bytes = buildPdf(
        pages.map(({ pieces, rotate, cropBox }) => ({
          rotate,
          cropBox,
          content: `${at(200, 400, 'Anker mit genug eigenem Text auf jeder Seite, damit sie nicht als Scan gilt und hundert Zeichen hat.')}${pieces
            .map((p) => {
              const [cos, sin] = [p.angle, p.angle - 90].map((deg) =>
                Math.cos((deg * Math.PI) / 180).toFixed(5),
              )
              return `BT /F1 ${p.size} Tf ${cos} ${sin} ${-Number(sin)} ${cos} ${p.x} ${p.y} Tm (${p.word}) Tj ET\n`
            })
            .join('')}`,
        })),
      )
      const result = await pdfExtractor.extract(bytes)
      expect(result.pages).toHaveLength(pages.length)
      expectInvariants(result)
      expect(await pdfExtractor.extract(bytes)).toEqual(result)
    }),
    { numRuns: 60 },
  )
})
