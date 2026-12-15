/**
 * Auswahl für Schritt 6 aus 5.3: welche Aussagen verglichen werden und welche Stellen einen Konflikt
 * klären könnten. Reine Funktionen. Sie entscheiden nichts, eine Reihenfolge ist kein Urteil.
 */
import type { Passage } from '../passages/split.ts'
import type { ClaimDocument, ExtractedClaim } from './extract.ts'

export interface PassageRef {
  documentTextId: string
  passageStart: number
}

/** `StoredClaim` passt ohne Umbau. */
export interface RelateClaim extends ExtractedClaim, PassageRef {
  id: string
  /** Aussage der vorigen Fassung, von der sie wörtlich übernommen ist. */
  carriedFrom?: string | null
}

export interface RelateDocument extends ClaimDocument {
  /** Dieselbe Zerlegung, aus der die Aussagen stammen, nach Position sortiert. */
  passages: readonly Passage[]
}

/** Schlüssel ist `documentTextId`. */
export type RelateDocuments = ReadonlyMap<string, RelateDocument>

/** Je größer, desto ähnlicher. null: für dieses Paar gibt es keinen Wert. */
export type Similarity = (a: PassageRef, b: PassageRef) => number | null

export interface CandidatePair {
  claim: RelateClaim
  candidate: RelateClaim
}

export interface CandidateInput {
  /** Aussagen, für die Gegenstücke gesucht werden. */
  claims: readonly RelateClaim[]
  /** Bestand, darf `claims` enthalten. */
  stock: readonly RelateClaim[]
  documents: RelateDocuments
  /** Schon verglichene Paare. */
  known?: Iterable<{ a: string; b: string }>
  similarity?: Similarity | undefined
}

/** Paare, in denen eine Aussage vorn steht. Als Gegenstück anderer zählt sie dort nicht mit. */
export const MAX_CANDIDATES = 10
/** So viele Plätze bleiben für das eigene Dokument. Sonst verdrängt eine lange Tabelle die anderen. */
export const OWN_DOCUMENT_SLOTS = 3
/** Stellen, die zu einem Konflikt dazugelesen werden. */
export const MAX_PLACES = 6
/** Im Dokumentanfang stehen oft Aktenzeichen, Stand und Geltungsbereich. */
export const HEAD_CHARS = 300

/** Nur für die Reihenfolge. Ob eine Stelle wirklich etwas ersetzt, entscheidet das Modell. */
const CLAUSE =
  /ersetz|ersatz|ablös|abgelöst|aufgehoben|aufhebung|hebt|außer kraft|anstelle|ungültig|unberührt|änder|ergänz|nachtrag|klarstell|maßgeblich|vorrang|supersed|replac|repeal|amend|prevail/iu

const compare = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0)

export const pairKey = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a])

export function documentOf(documents: RelateDocuments, { documentTextId }: PassageRef) {
  const document = documents.get(documentTextId)
  if (!document) throw new Error(`Dokument ${documentTextId} fehlt`)
  return document
}

const normalize = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐‑‒–—]/g, '-')

/** Trigramme je Wort: findet auch Beugungen und Teile zusammengesetzter Wörter. */
function trigrams(text: string): Set<string> {
  const result = new Set<string>()
  for (const word of normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []) {
    const padded = ` ${word} `
    for (let i = 0; i + 3 <= padded.length; i++) result.add(padded.slice(i, i + 3))
  }
  return result
}

/** Die Eingaben ändern sich nie, deshalb reicht eine Berechnung je Objekt. */
function memo<K extends object, V>(compute: (key: K) => V): (key: K) => V {
  const known = new WeakMap<K, V>()
  return (key) => {
    const before = known.get(key)
    if (before !== undefined) return before
    const value = compute(key)
    known.set(key, value)
    return value
  }
}

const topicOf = memo((claim: RelateClaim) => trigrams(`${claim.subject} ${claim.attribute}`))

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0
  for (const gram of a) if (b.has(gram)) count++
  return count
}

function sameTopic(a: RelateClaim, b: RelateClaim): number {
  const [x, y] = [topicOf(a), topicOf(b)]
  return x.size + y.size === 0 ? 0 : (2 * shared(x, y)) / (x.size + y.size)
}

const MONTHS =
  'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' ')

interface Names {
  codes: RegExp[]
  dates: string[]
  words: string[]
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Woran andere Dokumente dieses erkennen: Aktenzeichen aus Titel und Dokumentanfang, Datum, Titel. */
const namesOf = memo(({ title, date, text }: RelateDocument): Names => {
  const head = `${title}\n${text.slice(0, HEAD_CHARS)}`.replace(/[‐‑‒–—]/g, '-')
  const tokens = head.split(/\s+/).map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
  const codes = tokens.filter(
    (t) =>
      /\d/.test(t) &&
      !/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/.test(t) &&
      (/\p{L}/u.test(t) ? t.length >= 4 : /[-/]/.test(t) && t.length >= 5),
  )
  codes.push(...(head.match(/(?<![\p{L}\p{N}])\p{Lu}{2,} \d+(?![\p{L}\p{N}])/gu) ?? []))
  const [, year = '', month = '', day = ''] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date ?? '') ?? []
  const name = MONTHS[Number(month) - 1]
  return {
    codes: [...new Set(codes.map((c) => c.toLowerCase()))].map(
      (c) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(c)}(?![\\p{L}\\p{N}])`, 'u'),
    ),
    dates: name
      ? [
          `${Number(day)}. ${name} ${year}`.toLowerCase(),
          `${day}.${month}.${year}`,
          `${Number(day)}.${Number(month)}.${year}`,
          `${year}-${month}-${day}`,
        ]
      : [],
    words: normalize(title).match(/\p{L}{4,}/gu) ?? [],
  }
})

/** Nennt der Text das Dokument? Aktenzeichen wiegen mehr als Datum, Datum mehr als der Titel. */
function mentions(text: string, document: RelateDocument): number {
  const { codes, dates, words } = namesOf(document)
  const haystack = normalize(text).replace(/\s+/g, ' ')
  if (codes.some((code) => code.test(haystack))) return 1
  if (dates.some((date) => haystack.includes(date))) return 0.7
  const found = words.filter((word) => haystack.includes(word)).length
  return words.length > 0 && found / words.length >= 0.6 ? 0.5 : 0
}

/** Absteigend nach Wert, ohne Wert fällt heraus. `id` macht die Reihenfolge eindeutig. */
function rank<T>(items: readonly T[], id: (item: T) => string, score: (item: T) => number): T[] {
  return items
    .map((item) => ({ item, id: id(item), score: score(item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || compare(a.id, b.id))
    .map(({ item }) => item)
}

/**
 * Reihum aus jeder Rangliste das nächste noch nicht gewählte. So setzt sich auch durch, was nur ein
 * einziges Merkmal findet, etwa andere Worte für dasselbe über die Ähnlichkeit der Passagen.
 */
function interleave<T>(rankings: readonly T[][]): T[] {
  const result = new Set<T>()
  const iterators = rankings.map((ranking) => ranking.values())
  for (let open = true; open; ) {
    open = false
    for (const iterator of iterators) {
      for (let next = iterator.next(); !next.done; next = iterator.next()) {
        if (result.has(next.value)) continue
        result.add(next.value)
        open = true
        break
      }
    }
  }
  return [...result]
}

function sameValue(a: RelateClaim, b: RelateClaim): number {
  const same = (x: string | null, y: string | null) =>
    x !== null && y !== null && normalize(x).trim() === normalize(y).trim()
  return Number(same(a.unit, b.unit)) + Number(same(a.value, b.value))
}

function orderCandidates(
  claim: RelateClaim,
  others: readonly RelateClaim[],
  { documents, similarity }: CandidateInput,
): RelateClaim[] {
  const quoteOf = (c: RelateClaim) => documentOf(documents, c).text.slice(c.start, c.end)
  const own = quoteOf(claim)
  const ranked = (score: (other: RelateClaim) => number) => rank(others, (c) => c.id, score)
  return interleave([
    ranked((other) => sameTopic(claim, other)),
    ranked((other) => similarity?.(claim, other) ?? 0),
    ranked((other) => {
      const value = sameValue(claim, other)
      return value === 0 ? 0 : value + sameTopic(claim, other)
    }),
    ranked((other) => {
      if (other.documentTextId === claim.documentTextId) return 0
      const mentioned =
        mentions(own, documentOf(documents, other)) +
        mentions(quoteOf(other), documentOf(documents, claim))
      return mentioned === 0 ? 0 : mentioned + sameTopic(claim, other)
    }),
    // Ohne jedes Merkmal zuletzt: Freie Plätze kosten keinen weiteren Aufruf.
    ranked(() => 1),
  ])
}

/**
 * Höchstens `MAX_CANDIDATES` Paare je Aussage aus `claims`, jedes Paar nur einmal. Aussagen derselben
 * Passage und nicht gestützte werden nicht verglichen.
 */
export function selectCandidates(input: CandidateInput): CandidatePair[] {
  const seen = new Set<string>()
  for (const { a, b } of input.known ?? []) seen.add(pairKey(a, b))
  const pairs: CandidatePair[] = []
  for (const claim of input.claims) {
    if (claim.supported === 'nein') continue
    const others = input.stock.filter(
      (other) =>
        other.id !== claim.id &&
        other.supported !== 'nein' &&
        !(
          other.documentTextId === claim.documentTextId && other.passageStart === claim.passageStart
        ) &&
        !seen.has(pairKey(claim.id, other.id)),
    )
    const isOwn = (other: RelateClaim) => other.documentTextId === claim.documentTextId
    const own = orderCandidates(claim, others.filter(isOwn), input)
    const foreign = orderCandidates(
      claim,
      others.filter((other) => !isOwn(other)),
      input,
    )
    const ownSlots = Math.min(
      own.length,
      Math.max(OWN_DOCUMENT_SLOTS, MAX_CANDIDATES - foreign.length),
    )
    for (const candidate of [
      ...foreign.slice(0, MAX_CANDIDATES - ownSlots),
      ...own.slice(0, ownSlots),
    ]) {
      seen.add(pairKey(claim.id, candidate.id))
      pairs.push({ claim, candidate })
    }
  }
  return pairs
}

const wordsOf = memo((passage: Passage & { text: string }) => trigrams(passage.text))
const passagesOf = memo((document: RelateDocument) =>
  document.passages.map((p) => ({ ...p, text: document.text.slice(p.start, p.end) })),
)

/**
 * Stellen, die den Konflikt zwischen zwei Aussagen klären könnten, die aussichtsreichste zuerst. Auch
 * Passagen ohne Aussagen zählen. Dieselbe Auswahl gilt für beide Richtungen: Kommt die klärende Stelle
 * zuletzt, gehört sie genau dann dazu, wenn sie auch vorher dazugehört hätte.
 */
export function selectPlaces(
  [a, b]: readonly [RelateClaim, RelateClaim],
  documents: RelateDocuments,
  similarity?: Similarity,
): PassageRef[] {
  const sides = [a, b]
  const places = [...documents].flatMap(([documentTextId, document]) =>
    passagesOf(document)
      .filter(
        ({ start }) =>
          !sides.some((s) => s.documentTextId === documentTextId && s.passageStart === start),
      )
      .map((passage) => {
        const ref: PassageRef = { documentTextId, passageStart: passage.start }
        const mentioned = sides
          .filter((s) => s.documentTextId !== documentTextId)
          .reduce((sum, s) => sum + mentions(passage.text, documentOf(documents, s)), 0)
        const topic = Math.max(
          ...sides.map((s) => shared(topicOf(s), wordsOf(passage)) / (topicOf(s).size || 1)),
        )
        const related = mentioned > 0 || sides.some((s) => s.documentTextId === documentTextId)
        const clause = CLAUSE.test(passage.text)
        const similar = Math.max(...sides.map((s) => similarity?.(s, ref) ?? 0))
        return { ref, mentioned, topic, clause, related, similar }
      }),
  )
  type Place = (typeof places)[number]
  const ranked = (score: (place: Place) => number) =>
    rank(
      places,
      ({ ref }) => `${ref.documentTextId}:${String(ref.passageStart).padStart(12, '0')}`,
      score,
    )
  return interleave([
    ranked((p) => (p.clause && p.related ? 1 + p.mentioned + p.topic : 0)),
    ranked((p) => (p.mentioned > 0 ? p.mentioned + p.topic : 0)),
    ranked((p) => (p.clause && p.topic >= 0.3 ? p.topic : 0)),
    ranked((p) => p.similar),
    ranked((p) => (p.topic >= 0.3 ? p.topic : 0)),
  ])
    .slice(0, MAX_PLACES)
    .map(({ ref }) => ref)
}
