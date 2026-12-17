/** Soll gegen Ist für den Novara-Lauf. Nur Rechnen, kein Browser und keine Dateien. */
import type { NovaraSuite } from '../evals/novara.ts'
import type { AnswerView, NotebookView } from '../src/shared/api.ts'
import type { ClaimView, ConflictView, DiffEntry, PlaceView } from '../src/shared/knowledge.ts'
import { formatValue, isOpen } from '../web/src/lib/knowledge.ts'

export type Step = NovaraSuite['steps'][number]
export type Question = Step['questions'][number]
type Expected = Step['expect']['conflicts'][number]

/** Eine Zeile des Berichts. Englisch, weil der Bericht englisch ist. */
export interface Check {
  name: string
  expected: string
  actual: string
  pass: boolean
  /** Belege zur Abweichung: Zitate, Konflikte, Fehlermeldungen. */
  details?: string[]
}

/** „03_Vorstandsbeschluss_BR-041.pdf“ ist Dokument 03. */
export const documentNumber = (fileName: string) => /^\d{2}(?=_)/.exec(fileName)?.[0] ?? fileName

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const list = (items: readonly string[]) => (items.length > 0 ? items.join(', ') : 'none')

/** Versionen eines Notebooks nach Dokumentnummer, für Belege und Aussagen. */
export function documentIndex({ sources }: NotebookView) {
  const versions = sources.flatMap((source) => source.versions)
  return {
    selected: versions
      .filter((v) => v.selected)
      .map((v) => documentNumber(v.fileName))
      .sort(),
    ofVersion: (id: string) =>
      documentNumber(versions.find((v) => v.id === id)?.fileName ?? 'deleted'),
    ofText: (id: string | null) =>
      documentNumber(versions.find((v) => v.documentTextId === id)?.fileName ?? 'deleted'),
  }
}
export type DocumentIndex = ReturnType<typeof documentIndex>

/** Kommt der Wert vor? Markdown und Umbrüche zählen nicht, „154 €“ ist nicht „54 €“. */
export function hasFact(text: string, fact: string): boolean {
  const plain = flat(text.replace(/[*_`]/g, '')).toLowerCase()
  const wanted = flat(fact).toLowerCase()
  for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, at + 1)) {
    const inNumber =
      (/^\d/.test(wanted) && /\d[.,]?$/.test(plain.slice(0, at))) ||
      (/\d$/.test(wanted) && /^[.,]?\d/.test(plain.slice(at + wanted.length)))
    if (!inNumber) return true
  }
  return false
}

/** Bereich des Zitats im Dokumenttext, Leerraum zählt nicht. */
export function locate(text: string, quote: string): { start: number; end: number } | null {
  const positions: number[] = []
  let dense = ''
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i] ?? '')) continue
    positions.push(i)
    dense += text[i]
  }
  const wanted = quote.replace(/\s+/g, '')
  const at = dense.indexOf(wanted)
  const [start, last] = [positions[at], positions[at + wanted.length - 1]]
  return wanted === '' || start === undefined || last === undefined
    ? null
    : { start, end: last + 1 }
}

export const answerText = ({ segments }: AnswerView) => segments.map((s) => s.text).join('')
export const citationsOf = ({ segments }: AnswerView) => segments.flatMap((s) => s.citations)

/** Satz wie „Dazu steht nichts in den Passagen“. Nur ein Hinweis, gelesen wird die Antwort trotzdem. */
const REFUSAL = [
  /\b(nicht|nichts|keine?|keinerlei|weder)\b[^.!?]*\b(passagen?|quellen?|dokument\w*|unterlagen|text\w*)\b/i,
  /\b(passagen?|quellen?|dokument\w*|unterlagen|text\w*)\b[^.!?]*\b(nicht|nichts|keine?|keinerlei|weder)\b/i,
  /\bkeine?\b[^.!?]*\b(angaben?|informationen?|hinweise?)\b/i,
]

/** Was die App geantwortet hat, in den Begriffen des Berichts. */
export function actualStatus(answer: AnswerView): string {
  if (answer.status !== 'fertig') return `incomplete: ${answer.error ?? answer.status}`
  if (answer.searchStatus !== 'ok') return `search ${answer.searchStatus}`
  const text = answerText(answer)
  if (text.trim() === '') return 'not in sources'
  const refused = REFUSAL.some((pattern) => pattern.test(text))
  if (citationsOf(answer).length === 0)
    return refused ? 'not in sources' : 'answered without evidence'
  return refused ? 'answered or declined, with evidence' : 'answered'
}

const isPair = (conflict: ConflictView, { documents }: Expected, index: DocumentIndex) =>
  conflict.claims
    .map((claim) => index.ofVersion(claim.place.versionId))
    .sort()
    .join() === [...documents].sort().join()

const statusNames: Record<ConflictView['status'], string> = {
  offen: 'open',
  'zu klären': 'to be clarified',
  aufgelöst: 'resolved',
  entschieden: 'decided',
}

const placeText = (place: PlaceView, index: DocumentIndex) =>
  `${index.ofVersion(place.versionId)}${place.page === null ? '' : ` p. ${place.page}`}: „${flat(place.quoted)}“`

function claimText(claim: ClaimView, index: DocumentIndex): string {
  const { subject, attribute, period, scope, basis, modality, negated } = claim
  const limits = [period, scope, basis, modality === 'gilt' ? null : modality].filter(Boolean)
  return `${subject}, ${attribute}: ${negated ? 'not ' : ''}${formatValue(claim)}${limits.length > 0 ? ` (${limits.join('; ')})` : ''} – ${placeText(claim.place, index)}`
}

export function conflictText(conflict: ConflictView, index: DocumentIndex): string {
  const [a, b] = conflict.claims
  return [
    `[${statusNames[conflict.status]}] ${claimText(a, index)}  ⟷  ${claimText(b, index)}`,
    conflict.preferredId &&
      `takes precedence: ${formatValue(conflict.preferredId === a.id ? a : b)}`,
    conflict.question && `question: ${flat(conflict.question)}`,
    conflict.evidence.length > 0 &&
      `resolved by ${conflict.evidence.map((p) => placeText(p, index)).join(' and ')}`,
  ]
    .filter(Boolean)
    .join(' | ')
}

const pairText = ({ documents, status, preferred, optional }: Expected) =>
  `${documents.join(' vs ')} ${statusNames[status]}${preferred ? `, ${preferred} takes precedence` : ''}${optional ? ' (optional)' : ''}`

/** Dokument, dessen Aussage Vorrang hat. */
function preferredOf({ claims, preferredId }: ConflictView, index: DocumentIndex) {
  const claim = claims.find(({ id }) => id === preferredId)
  return claim && index.ofVersion(claim.place.versionId)
}

/** Teilt die Konflikte in erwartete und weitere. Je Erwartung zählt genau einer. */
export function matchConflicts(
  conflicts: readonly ConflictView[],
  expected: readonly Expected[],
  index: DocumentIndex,
) {
  const rest = [...conflicts]
  const pairs = expected.map((entry) => {
    const same = rest.filter((conflict) => isPair(conflict, entry, index))
    const found = same.find(({ status }) => status === entry.status) ?? same[0]
    if (found) rest.splice(rest.indexOf(found), 1)
    return { expected: entry, found }
  })
  return { pairs, further: rest }
}

export function conflictChecks(
  conflicts: readonly ConflictView[],
  expected: readonly Expected[],
  index: DocumentIndex,
): Check[] {
  const { pairs, further } = matchConflicts(conflicts, expected, index)
  return [
    ...pairs.map(({ expected: entry, found }) => ({
      name: `Conflict ${entry.documents.join(' vs ')}`,
      expected: pairText(entry),
      actual: found
        ? `${statusNames[found.status]}${found.preferredId ? `, ${preferredOf(found, index)} takes precedence` : ''}`
        : 'not reported',
      pass:
        (!found && entry.optional === true) ||
        (found?.status === entry.status &&
          (!entry.preferred || preferredOf(found, index) === entry.preferred)),
      details: found ? [conflictText(found, index)] : [],
    })),
    {
      name: 'Further conflicts',
      expected: 'none',
      actual:
        further.length === 0
          ? 'none'
          : `${further.length} (${further.filter(isOpen).length} open or to be clarified)`,
      pass: further.length === 0,
      details: further.map((conflict) => conflictText(conflict, index)),
    },
  ]
}

const diffKinds: Record<DiffEntry['kind'], string> = {
  neu: 'new',
  geändert: 'changed',
  entfallen: 'dropped',
  'nicht erneut gefunden': 'not found again',
  bestätigt: 'confirmed',
  widerspricht: 'contradicts',
  'löst ab': 'supersedes',
  klärt: 'clarifies',
}

export function diffCheck(
  document: string,
  entries: readonly DiffEntry[],
  expected: 'leer' | 'nicht leer',
  index: DocumentIndex,
): Check {
  const changes = entries.filter(({ kind }) => kind !== 'bestätigt')
  return {
    name: `Knowledge diff of ${document}`,
    expected: expected === 'leer' ? 'empty' : 'not empty',
    actual: `${changes.length === 0 ? 'empty' : `${changes.length} changes`}, ${entries.length - changes.length} confirmed`,
    pass: (changes.length === 0) === (expected === 'leer'),
    details: changes.map(({ kind, before, after, conflict }) =>
      [
        `[${diffKinds[kind]}]`,
        before && `before: ${claimText(before, index)}`,
        after && `after: ${claimText(after, index)}`,
        !before && !after && conflict && conflictText(conflict, index),
      ]
        .filter(Boolean)
        .join(' '),
    ),
  }
}

/** Prüft eine Antwort. `texts` enthält den Dokumenttext je Dokumentnummer der erwarteten Belege. */
export function answerChecks(
  question: Question,
  answer: AnswerView,
  conflictsNow: readonly Expected[],
  index: DocumentIndex,
  texts: ReadonlyMap<string, string>,
): Check[] {
  const text = answerText(answer)
  const citations = citationsOf(answer)
  const cards = answer.knowledge?.conflicts ?? []
  const { pairs, further } = matchConflicts(cards, conflictsNow, index)
  const status = actualStatus(answer)
  const conflictShown = pairs.some(({ found }) => found?.status === 'offen')
  const checks: Check[] = []

  if (question.status === 'keine-antwort') {
    // Ein Beleg daneben ist erlaubt, solange die Antwort sagt, dass nichts dazu dasteht.
    const declined = ['not in sources', 'answered or declined, with evidence'].includes(status)
    checks.push({ name: 'Status', expected: 'not in sources', actual: status, pass: declined })
  } else {
    const answered = status.startsWith('answered') && citations.length > 0
    const wantsConflict = question.status === 'widerspruch'
    checks.push({
      name: 'Status',
      expected: wantsConflict ? 'conflict' : 'answered',
      actual: wantsConflict
        ? `${status}, ${conflictShown ? '' : 'no '}open conflict shown`
        : status,
      pass: answered && (!wantsConflict || conflictShown),
    })
  }

  if (question.facts.length > 0) {
    const missing = question.facts.filter((group) => !group.some((fact) => hasFact(text, fact)))
    checks.push({
      name: 'Facts',
      expected: question.facts.map((group) => group[0]).join(' + '),
      actual:
        missing.length === 0 ? 'all present' : `missing: ${missing.map((g) => g[0]).join(', ')}`,
      pass: missing.length === 0,
    })
  }

  for (const { document, quote } of question.evidence) {
    const fromDocument = citations.filter((c) => index.ofText(c.documentTextId) === document)
    const place = locate(texts.get(document) ?? '', quote)
    const hit = place && fromDocument.some((c) => c.start < place.end && c.end > place.start)
    checks.push({
      name: `Evidence ${document}`,
      expected: `„${flat(quote)}“`,
      actual: hit
        ? 'cited'
        : !place
          ? 'expected quote not in the extracted text'
          : fromDocument.length > 0
            ? `${document} cited, but a different passage`
            : `${document} not cited`,
      pass: Boolean(hit),
      details: fromDocument.map((c) => `${document}: „${flat(c.quoted)}“`),
    })
  }

  const wrong = [
    ...further,
    ...pairs.flatMap(({ expected, found }) =>
      found && found.status !== expected.status ? [found] : [],
    ),
  ]
  checks.push({
    name: 'Conflicts shown with the answer',
    expected: `at most ${list(conflictsNow.map(pairText))}`,
    actual: `${cards.length} shown, ${wrong.length} unexpected`,
    pass: wrong.length === 0,
    details: wrong.map((conflict) => conflictText(conflict, index)),
  })
  return checks
}
