import { DOMParser, type Element, onErrorStopParsing } from '@xmldom/xmldom'

/**
 * Nummern wie „§ 1“ oder „2.1“ stehen in Word nicht im Text, sondern ergeben sich aus Vorlagen.
 * Zitate zeigen auf den erzeugten Text; deshalb gilt überall: lieber keine Nummer als eine falsche.
 */

const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8]

/** Angabe am Absatz selbst. Was fehlt, kommt aus der Formatvorlage. */
export interface DirectNumbering {
  list?: string | undefined
  level?: number | undefined
}

export interface Label {
  level: number
  /** Leer bei Aufzählungspunkten und wenn die Nummer nicht sicher feststeht. */
  text: string
}

interface Style {
  id: string
  name: string
  basedOn: string | undefined
  outlineLevel: number | undefined
  list: string | undefined
  level: number | undefined
}

interface Level {
  start: number | undefined
  format: string | undefined
  text: string | undefined
  /** 0: zählt immer weiter; n: beginnt nur nach Ebenen bis n (ab 1 gezählt) neu. */
  restart: number | undefined
  /** Alle Nummern im Text als arabische Ziffern. */
  legal: boolean
  style: string | undefined
}

interface Template {
  id: string
  levels: Map<number, Level>
  listStyle: string | undefined
}

interface List {
  template: string
  starts: Map<number, number>
  levels: Map<number, Level>
}

/** Listen mit derselben Vorlage teilen sich die Zähler. */
interface Counters {
  counts: (number | undefined)[]
  unsure: boolean[]
  /** Listen und Ebenen, die schon vorkamen. */
  seen: Set<string>
  /** Wie `seen`: übersprungen, bevor der Neustart der Liste dort greifen konnte. */
  skipped: Set<string>
  last: string
  restarted: boolean
  /** Vorlage, über die die Zähler zuerst erreicht wurden. */
  entry: string
}

// --- XML ---

function parse(xml: string | undefined): Element | null {
  if (!xml) return null
  return new DOMParser({ onError: onErrorStopParsing }).parseFromString(xml, 'text/xml')
    .documentElement
}

function children(parent: Element | null | undefined, name: string): Element[] {
  const found: Element[] = []
  for (let node = parent?.firstChild; node; node = node.nextSibling) {
    if (node.nodeName === name) found.push(node as Element)
  }
  return found
}

const child = (parent: Element | null | undefined, name: string) => children(parent, name)[0]

const value = (parent: Element | null | undefined, name: string) =>
  child(parent, name)?.getAttribute('w:val') ?? undefined

function integer(text: string | null | undefined): number | undefined {
  return text && /^\d{1,9}$/.test(text) ? Number(text) : undefined
}

function readLevels(parent: Element): Map<number, Level> {
  const levels = new Map<number, Level>()
  for (const element of children(parent, 'w:lvl')) {
    const index = integer(element.getAttribute('w:ilvl'))
    if (index === undefined) continue
    const legal = child(element, 'w:isLgl')
    levels.set(index, {
      start: integer(value(element, 'w:start')),
      format: value(element, 'w:numFmt'),
      text: value(element, 'w:lvlText'),
      restart: integer(value(element, 'w:lvlRestart')),
      legal: !!legal && !/^(0|false|off)$/.test(legal.getAttribute('w:val') ?? ''),
      style: value(element, 'w:pStyle'),
    })
  }
  return levels
}

// --- Schreibweisen ---

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
]

function roman(count: number): string | null {
  if (count < 1 || count > 3999) return null
  let rest = count
  let result = ''
  for (const [size, sign] of ROMAN) {
    for (; rest >= size; rest -= size) result += sign
  }
  return result
}

/** Nach z folgen aa, bb, cc. */
function letters(count: number): string | null {
  if (count < 1 || count > 260) return null
  return String.fromCharCode(97 + ((count - 1) % 26)).repeat(Math.ceil(count / 26))
}

/** null bei Schreibweisen, die wir nicht kennen. */
function formatCount(count: number, format: string | undefined): string | null {
  switch (format) {
    case 'decimal':
      return String(count)
    case 'decimalZero':
      return String(count).padStart(2, '0')
    case 'lowerLetter':
      return letters(count)
    case 'upperLetter':
      return letters(count)?.toUpperCase() ?? null
    case 'lowerRoman':
      return roman(count)
    case 'upperRoman':
      return roman(count)?.toUpperCase() ?? null
    case 'none':
      return ''
    default:
      return null
  }
}

// --- Vorlagen und Zähler ---

export class WordStyles {
  readonly #styles = new Map<string, Style>()
  readonly #listStyles = new Map<string, string | undefined>()
  readonly #chains = new Map<string, Style[]>()
  #defaultStyle: string | undefined
  readonly #templates = new Map<string, Template>()
  readonly #lists = new Map<string, List>()
  readonly #counters = new Map<Template, Counters>()

  constructor(stylesXml: string | undefined, numberingXml: string | undefined) {
    for (const element of children(parse(stylesXml), 'w:style')) {
      const id = element.getAttribute('w:styleId') ?? ''
      const type = element.getAttribute('w:type')
      const properties = child(element, 'w:pPr')
      const numbering = child(properties, 'w:numPr')
      const list = value(numbering, 'w:numId')
      if (type === 'numbering') this.#listStyles.set(id, list)
      // Bei doppelten Kennungen gilt die erste.
      if (type !== 'paragraph' || this.#styles.has(id)) continue
      if (/^(1|true|on)$/.test(element.getAttribute('w:default') ?? '')) this.#defaultStyle ??= id
      this.#styles.set(id, {
        id,
        name: value(element, 'w:name') ?? '',
        basedOn: value(element, 'w:basedOn'),
        outlineLevel: integer(value(properties, 'w:outlineLvl')),
        list,
        level: integer(value(numbering, 'w:ilvl')),
      })
    }
    const numbering = parse(numberingXml)
    for (const element of children(numbering, 'w:abstractNum')) {
      const id = element.getAttribute('w:abstractNumId') ?? ''
      const listStyle = value(element, 'w:numStyleLink')
      this.#templates.set(id, { id, levels: readLevels(element), listStyle })
    }
    for (const element of children(numbering, 'w:num')) {
      const list: List = {
        template: value(element, 'w:abstractNumId') ?? '',
        starts: new Map(),
        levels: new Map(),
      }
      for (const override of children(element, 'w:lvlOverride')) {
        const index = integer(override.getAttribute('w:ilvl'))
        const start = integer(value(override, 'w:startOverride'))
        if (index !== undefined && start !== undefined) list.starts.set(index, start)
        for (const [level, definition] of readLevels(override)) list.levels.set(level, definition)
      }
      this.#lists.set(element.getAttribute('w:numId') ?? '', list)
    }
  }

  /** Ebene 1 bis 6 oder 0. Der Name ist auch in deutschen Dateien „heading 1“, die Kennung nicht. */
  headingLevel(styleId: string | null | undefined): number {
    const isHeading = /^(?:heading|überschrift|berschrift) ?([1-9])$/i
    const chain = this.#chain(styleId)
    if (chain.length === 0) return Math.min(Number(isHeading.exec(styleId ?? '')?.[1] ?? 0), 6)
    for (const { name, outlineLevel } of chain) {
      const named = isHeading.exec(name)
      if (named) return Math.min(Number(named[1]), 6)
      // 9 heißt ausdrücklich Textkörper, etwa beim Titel des Inhaltsverzeichnisses.
      if (outlineLevel !== undefined) return outlineLevel >= 9 ? 0 : Math.min(outlineLevel + 1, 6)
    }
    return 0
  }

  /** Muss für jeden Absatz genau einmal und in Lesereihenfolge laufen, auch für leere. */
  nextLabel(styleId: string | null | undefined, direct: DirectNumbering): Label | null {
    const chain = this.#chain(styleId)
    const styleList = chain.find((style) => style.list !== undefined)?.list
    const listId = direct.list ?? styleList
    const list = this.#lists.get(listId ?? '')
    // Liste 0 schaltet die Nummerierung der Formatvorlage ab.
    if (!listId || listId === '0' || !list) return null
    const template = this.#resolve(list)
    if (!template) return { level: 0, text: '' }

    const linked = chain
      .map(({ id }) => [...template.levels].find(([, level]) => level.style === id)?.[0])
      .find((level) => level !== undefined)
    const inherited = chain.find((style) => style.level !== undefined)?.level
    const styleLevel = linked ?? inherited ?? 0
    const level = direct.level ?? (direct.list ? 0 : styleLevel)
    const clear =
      direct.level !== undefined ||
      (direct.list ? styleLevel === 0 : (linked ?? styleLevel) === (inherited ?? styleLevel))

    const counters = this.#countersOf(template, list.template)
    if (!clear || !LEVELS.includes(level)) {
      counters.unsure.fill(true)
      return { level: 0, text: '' }
    }
    this.#count(counters, template, listId, list, level)
    return { level, text: this.#write(counters, template, list, level) }
  }

  /** Die Vorlage und alle, auf denen sie beruht, die eigene zuerst. */
  #chain(styleId: string | null | undefined): Style[] {
    const first = styleId ?? this.#defaultStyle ?? ''
    const known = this.#chains.get(first)
    if (known) return known
    const chain = new Set<Style>()
    let style = this.#styles.get(first)
    while (style && !chain.has(style)) {
      chain.add(style)
      style = this.#styles.get(style.basedOn ?? '')
    }
    const result = [...chain]
    this.#chains.set(first, result)
    return result
  }

  /** Folgt dem Verweis auf eine Listenformatvorlage bis zur Vorlage mit den Ebenen. */
  #resolve(list: List): Template | null {
    const visited = new Set<Template>()
    let template = this.#templates.get(list.template)
    while (template?.listStyle !== undefined) {
      if (visited.has(template)) return null
      visited.add(template)
      const next = this.#lists.get(this.#listStyles.get(template.listStyle) ?? '')
      template = this.#templates.get(next?.template ?? '')
    }
    return template ?? null
  }

  #countersOf(template: Template, entry: string): Counters {
    let counters = this.#counters.get(template)
    if (!counters) {
      counters = {
        counts: [],
        unsure: LEVELS.map(() => false),
        seen: new Set(),
        skipped: new Set(),
        last: '',
        restarted: false,
        entry,
      }
      this.#counters.set(template, counters)
    }
    // Ob Word über verschiedene Verweise gemeinsam zählt, ist nicht festgelegt.
    if (counters.entry !== entry) counters.unsure.fill(true)
    return counters
  }

  #count(counters: Counters, template: Template, listId: string, list: List, level: number): void {
    const { counts, unsure, seen, skipped } = counters
    const definition = list.levels.get(level) ?? template.levels.get(level)
    const override = list.starts.get(level)

    // Zurück zu einer früheren Liste, nachdem eine andere neu begonnen hat: Stand unklar.
    if (counters.last !== listId && seen.has(listId) && counters.restarted) unsure.fill(true)
    counters.last = listId
    counters.restarted ||= list.starts.size > 0
    seen.add(listId)

    const key = `${listId}/${level}`
    const first = !seen.has(key)
    seen.add(key)
    for (const upper of LEVELS.slice(0, level)) this.#skip(counters, template, listId, list, upper)

    const start = override ?? definition?.start
    const count = counts[level]
    if (first && override !== undefined) {
      counts[level] = override
      // Nach einem Sprung zeigt Word hier je nach Liste den Startwert oder schon den nächsten.
      unsure[level] = skipped.has(key)
    } else if (count === undefined) {
      counts[level] = start ?? 0
      if (start === undefined) unsure[level] = true
    } else {
      counts[level] = count + 1
    }
    const replaced = list.levels.get(level)
    if (
      replaced &&
      override === undefined &&
      replaced.start !== template.levels.get(level)?.start
    ) {
      unsure[level] = true
    }

    for (const lower of LEVELS.slice(level + 1)) {
      const restart = (list.levels.get(lower) ?? template.levels.get(lower))?.restart
      if (restart !== undefined && level >= restart) continue
      counts[lower] = undefined
      unsure[lower] = false
      for (const key of skipped) if (key.endsWith(`/${lower}`)) skipped.delete(key)
    }
  }

  /**
   * Fehlt über einem Absatz eine Ebene, zählt Word sie mit ihrem Startwert mit: Nach „§ 1“ und „a)“
   * folgt „(2)“. Mit dem Neustart einer Liste verrechnet Word das uneinheitlich.
   */
  #skip(counters: Counters, template: Template, listId: string, list: List, level: number): void {
    const { counts, unsure, seen, skipped } = counters
    const start = template.levels.get(level)?.start
    const override = list.starts.get(level)
    const key = `${listId}/${level}`
    if (override !== undefined && !seen.has(key) && !skipped.has(key)) {
      skipped.add(key)
      if (counts[level] !== undefined || override !== start) unsure[level] = true
    }
    if (counts[level] !== undefined) return
    counts[level] = override ?? start ?? 0
    const replaced = list.levels.get(level)
    if (override === undefined && (start === undefined || (replaced && replaced.start !== start))) {
      unsure[level] = true
    }
  }

  #write({ counts, unsure }: Counters, template: Template, list: List, level: number): string {
    const definitionOf = (index: number) => list.levels.get(index) ?? template.levels.get(index)
    const definition = definitionOf(level)
    if (definition?.text === undefined || definition.format === 'bullet') return ''
    // Auch ohne Platzhalter im Text muss die Schreibweise bekannt sein.
    if (formatCount(1, definition.format) === null) return ''
    let known = true
    const text = definition.text.replace(/%([1-9])/g, (_, digit: string) => {
      const index = Number(digit) - 1
      const count = counts[index]
      const format = definition.legal ? 'decimal' : definitionOf(index)?.format
      const part =
        index > level || count === undefined || unsure[index] ? null : formatCount(count, format)
      if (part === null) known = false
      return part ?? ''
    })
    return known ? text.trim() : ''
  }
}
