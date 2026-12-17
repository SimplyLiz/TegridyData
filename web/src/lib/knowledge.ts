import type { NotebookView, VersionView } from '../../../src/shared/api.ts'
import type {
  ClaimSnapshot,
  ClaimView,
  ConflictView,
  DecisionRequest,
  DecisionView,
  DiffEntry,
  KnowledgeRunView,
  KnowledgeView,
  PlaceView,
} from '../../../src/shared/knowledge.ts'
import type { TitleOf } from './title.ts'

export const isRunning = (run: KnowledgeRunView) =>
  run.status === 'wartet' || run.status === 'laeuft'

/** Erst nach dem Abgleichen weiß man etwas über Widersprüche. */
export const isReconciled = (run: KnowledgeRunView | undefined) =>
  run?.step === 'abgleichen' && run.status === 'fertig'

/**
 * Wie viel über Widersprüche bekannt ist. Nur `vollständig` erlaubt die Aussage, dass keiner bekannt
 * ist. Alles andere heißt: Es wurde nicht oder nicht ganz geprüft.
 */
export type Coverage =
  | { kind: 'lädt' }
  | { kind: 'fehler'; message: string }
  | { kind: 'nicht verfügbar' }
  | { kind: 'ohne Quellen' }
  | { kind: 'läuft'; open: number; total: number; failed: number }
  | { kind: 'lückenhaft'; open: number; total: number; failed: number }
  | { kind: 'vollständig'; total: number }

export interface KnowledgeSource {
  view: KnowledgeView | null
  error: string | null
  /** Der Server liefert die Wissensfunktionen nicht. */
  unsupported: boolean
}

export function coverageOf(
  { view, error, unsupported }: KnowledgeSource,
  notebook: NotebookView,
): Coverage {
  if (unsupported || view?.available === false) return { kind: 'nicht verfügbar' }
  if (error) return { kind: 'fehler', message: error }
  if (!view) return { kind: 'lädt' }
  const selected = notebook.sources
    .flatMap((source) => source.versions)
    .filter((version) => version.selected && version.import.status === 'durchsuchbar')
  if (selected.length === 0) return { kind: 'ohne Quellen' }
  const runs = selected.map((version) => runOf(view, version.id))
  const open = runs.filter((run) => !isReconciled(run)).length
  const total = selected.length
  if (open === 0) return { kind: 'vollständig', total }
  const failed = runs.filter((run) => run?.status === 'fehler').length
  const running = runs.some((run) => run && isRunning(run))
  return { kind: running ? 'läuft' : 'lückenhaft', open, total, failed }
}

export const runOf = (view: KnowledgeView | null, versionId: string) =>
  view?.runs.find((run) => run.versionId === versionId)

/** Status einer durchsuchbaren Fassung in einer Zeile. `normal` heißt: Niemand muss etwas wissen. */
export function versionStatus(
  version: VersionView,
  { view, error, unsupported }: KnowledgeSource,
): { text: string; tone: 'normal' | 'ruhig' | 'läuft' | 'fehler' } {
  const searchable = 'Durchsuchbar'
  if (version.import.status !== 'durchsuchbar') return { text: '', tone: 'normal' }
  if (unsupported || view?.available === false) return { text: searchable, tone: 'normal' }
  if (!view)
    return error
      ? { text: `${searchable}, Wissensstand unbekannt`, tone: 'ruhig' }
      : { text: searchable, tone: 'normal' }
  const run = runOf(view, version.id)
  if (!run) return { text: `${searchable}, Wissen noch nicht erschlossen`, tone: 'ruhig' }
  const progress = run.total > 0 ? ` ${run.done} von ${run.total}` : ''
  if (run.status === 'fehler')
    return {
      text: `${searchable}, ${run.step === 'abgleichen' ? 'Abgleichen' : 'Erschließen'} gescheitert${progress && ` nach${progress}`}`,
      tone: 'fehler',
    }
  if (run.status === 'wartet')
    return { text: `${searchable}, Wissen wartet auf das Erschließen`, tone: 'läuft' }
  if (run.status === 'laeuft')
    return {
      text: `${searchable}, Wissen wird ${run.step === 'abgleichen' ? 'abgeglichen' : 'erschlossen'}${progress}`,
      tone: 'läuft',
    }
  return isReconciled(run)
    ? { text: `${searchable}, Wissen erschlossen`, tone: 'normal' }
    : { text: `${searchable}, Wissen noch nicht abgeglichen`, tone: 'ruhig' }
}

type Valued = Pick<ClaimSnapshot, 'value' | 'unit'>

const symbols: Record<string, string> = { euro: '€', eur: '€', prozent: '%' }

/** „54 €“. Steht die Einheit schon im Wert, kommt sie nicht noch einmal. */
export function formatValue({ value, unit }: Valued): string {
  const shown = unit ? (symbols[unit.toLowerCase()] ?? unit) : ''
  return shown && !value.endsWith(shown) ? `${value} ${shown}` : value
}

const normal = (text: string | null) => (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Verschiedene Zeiträume: Dann ersetzt die neue Angabe die alte nicht, beide gelten für sich. */
export const samePeriod = (a: Pick<ClaimView, 'period'>, b: Pick<ClaimView, 'period'>) =>
  normal(a.period) === normal(b.period)

/** Aussage, die nicht mehr gilt. null, solange keine Vorrang hat. */
export function outranked(conflict: ConflictView): ClaimView | null {
  if (!conflict.preferredId) return null
  return conflict.claims.find((claim) => claim.id !== conflict.preferredId) ?? null
}

export const isOpen = ({ status }: ConflictView) => status === 'offen' || status === 'zu klären'

/** Was im Notebook auf eine Entscheidung wartet. null, wenn nichts offen ist. */
export function pendingOf(view: KnowledgeView | null): { count: number; label: string } | null {
  const open = view?.conflicts.filter(isOpen).length ?? 0
  if (open > 0) return { count: open, label: 'offen' }
  const reviews = view?.decisions.filter((decision) => decision.review).length ?? 0
  return reviews > 0 ? { count: reviews, label: 'zu prüfen' } : null
}

/** Was ein Konflikt in der Überschrift sagt. */
export function conflictTitle(conflict: ConflictView): string {
  switch (conflict.status) {
    case 'offen':
      return 'Die Quellen widersprechen sich'
    case 'zu klären':
      return 'Möglicher Widerspruch'
    case 'aufgelöst':
      return 'Konflikt aufgelöst'
    case 'entschieden':
      return conflict.preferredId
        ? 'Von dir entschieden: Vorrang'
        : 'Von dir entschieden: kein Widerspruch'
  }
}

/** Frage des Modells, sonst das, was sich aus den Angaben selbst ablesen lässt. */
export function missingForClarity(conflict: ConflictView): string[] {
  const missing = conflict.question ? [conflict.question] : []
  const [a, b] = conflict.claims
  if (!a.period || !b.period)
    missing.push('Mindestens eine Angabe nennt keinen Zeitraum, für den sie gilt.')
  if (!a.basis !== !b.basis) missing.push('Nur eine der beiden Angaben nennt eine Bezugsgröße.')
  if (missing.length === 0)
    missing.push('Keine der erschlossenen Textstellen sagt, welche Angabe Vorrang hat.')
  return missing
}

const isChange = (entry: DiffEntry) => entry.kind !== 'bestätigt'

/** Änderungen zuerst nach Gewicht, Bestätigtes getrennt: Es ändert nichts am Wissen. */
export function sortDiff(entries: readonly DiffEntry[]): {
  changes: DiffEntry[]
  confirmed: DiffEntry[]
} {
  const order = [
    'widerspricht',
    'klärt',
    'löst ab',
    'geändert',
    'neu',
    'entfallen',
    'nicht erneut gefunden',
  ]
  return {
    changes: entries.filter(isChange).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    confirmed: entries.filter((entry) => !isChange(entry)),
  }
}

export type Choice = { kind: 'verworfen' } | { kind: 'vorrang'; preferredId: string }

/**
 * Überträgt eine frühere Entscheidung als Vorschlag auf zwei neue Aussagen. null, wenn nicht eindeutig
 * ist, welche gemeint war. Gültig wird sie erst durch die Bestätigung des Nutzers.
 */
export function proposedChoice(decision: DecisionView, conflict: ConflictView): Choice | null {
  if (decision.kind === 'verworfen') return { kind: 'verworfen' }
  const [preferred] = decision.claims
  const matching = conflict.claims.filter(
    (claim) => claim.id === preferred.id || formatValue(claim) === formatValue(preferred),
  )
  const [only] = matching
  return matching.length === 1 && only ? { kind: 'vorrang', preferredId: only.id } : null
}

export function decisionRequest(
  conflict: ConflictView,
  choice: Choice,
  reason: string,
  replaces?: string,
): DecisionRequest {
  const [a, b] = conflict.claims
  const shared = {
    reason: reason.trim() || null,
    knownRelationIds: conflict.relationIds,
    ...(replaces ? { replaces } : {}),
  }
  return choice.kind === 'verworfen'
    ? { ...shared, kind: 'verworfen', claimIds: [a.id, b.id] }
    : {
        ...shared,
        kind: 'vorrang',
        preferredId: choice.preferredId,
        otherId: choice.preferredId === a.id ? b.id : a.id,
      }
}

/** Ausschnitt um eine Stelle, an Wortgrenzen geschnitten. null, wenn der Wortlaut dort nicht steht. */
export function excerptAround(
  text: string,
  { start, end, quoted }: { start: number; end: number; quoted: string },
  reach = 120,
): { before: string; marked: string; after: string } | null {
  if (start < 0 || end > text.length || text.slice(start, end) !== quoted) return null
  let from = Math.max(0, start - reach)
  let to = Math.min(text.length, end + reach)
  if (from > 0) from += Math.max(0, text.slice(from, start).search(/\s\S/) + 1)
  if (to < text.length) to = end + Math.max(0, text.slice(end, to).search(/\s\S*$/))
  return {
    before: `${from > 0 ? '… ' : ''}${text.slice(from, start)}`,
    marked: quoted,
    after: `${text.slice(end, to)}${to < text.length ? ' …' : ''}`,
  }
}

export interface Figure {
  /** Wert, möglichst kurz: „54 €“. */
  main: string
  /** Was im Wert noch dahinter stand: „netto pro Organisation“. */
  rest: string
}

const amount = /^(\d[\d.\s]*(?:,\d+)?)\s*(€|euro|eur|%|prozent)(?!\p{L})[\s,]*(.*)$/isu

/**
 * Betrag und Zusatz getrennt, auch wenn das Modell beides in den Wert geschrieben hat. Stehen im
 * Zusatz weitere Zahlen, etwa bei einer Spanne, bleibt der Wert ganz: Allein wäre der Betrag falsch.
 */
export function figureOf(claim: Valued): Figure {
  const [, number, unit, rest] = (claim.unit ? null : amount.exec(claim.value)) ?? []
  if (!number || !unit || rest === undefined || /\d/.test(rest))
    return { main: formatValue(claim), rest: '' }
  return { main: formatValue({ value: number.trim(), unit }), rest: rest.trim() }
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []

/** Bezugsgröße zum Wert, ohne zu wiederholen, was schon im Zusatz steht. null: nicht genannt. */
export function contextOf(claim: Valued & Pick<ClaimView, 'basis'>): string | null {
  const { rest } = figureOf(claim)
  if (!rest || !claim.basis) return rest || claim.basis
  const known = words(rest)
  return words(claim.basis).every((word) => known.includes(word)) ? rest : `${rest}, ${claim.basis}`
}

/** Gemeinsame Angabe beider Seiten. `verschieden`: Sie steht bei der einzelnen Aussage. */
export function sharedFact(
  { claims: [a, b] }: ConflictView,
  fact: 'scope' | 'period',
): { kind: 'gleich'; text: string } | { kind: 'verschieden' } | { kind: 'fehlt' } {
  if (normal(a[fact]) !== normal(b[fact])) return { kind: 'verschieden' }
  return a[fact] ? { kind: 'gleich', text: a[fact] } : { kind: 'fehlt' }
}

/** Reihenfolge zum Lesen: Was überholt ist, steht vor dem, was gilt. Sonst unverändert. */
export function orderedClaims(conflict: ConflictView): [ClaimView, ClaimView] {
  const [a, b] = conflict.claims
  return outranked(conflict)?.id === b.id ? [b, a] : [a, b]
}

export type EvidenceRole = 'ursprünglich' | 'konkurrierend' | 'aussagen' | 'auflösung' | 'weitere'

export interface EvidencePassage {
  key: string
  place: PlaceView
  /** Dieselbe Stelle belegt die Aussage und die Auflösung. Sie steht dann nur einmal da. */
  alsoResolves: boolean
}

export interface EvidenceGroup {
  role: EvidenceRole
  passages: EvidencePassage[]
}

export const claimKey = (claim: Pick<ClaimView, 'id'>) => `aussage ${claim.id}`
const placeKey = (place: PlaceView) => `beleg ${place.documentTextId} ${place.start} ${place.end}`

/**
 * Ordnet die gespeicherten Belege nach ihrer Rolle, nur nach Dokument und Position: Was eine der
 * beiden Aussagen noch einmal enthält oder aus dem überholten Dokument stammt, begründet den Vorrang
 * nicht selbst. Bleibt so nichts übrig, zählen alle Belege der Relation als Auflösung.
 */
export function evidenceGroups(conflict: ConflictView): EvidenceGroup[] {
  const { claims, evidence } = conflict
  const lost = outranked(conflict)
  const same = (a: PlaceView, b: PlaceView) => placeKey(a) === placeKey(b)
  const overlaps = (a: PlaceView, b: PlaceView) =>
    a.documentTextId === b.documentTextId && a.start < b.end && b.start < a.end
  const decides = evidence.filter(
    (place) =>
      place.documentTextId !== lost?.place.documentTextId &&
      !claims.some((claim) => overlaps(claim.place, place)),
  )
  const resolving = decides.length > 0 ? decides : evidence
  const others = evidence.filter(
    (place) => !resolving.includes(place) && !claims.some((claim) => same(claim.place, place)),
  )
  const ofClaim = (claim: ClaimView): EvidencePassage => ({
    key: claimKey(claim),
    place: claim.place,
    alsoResolves: decides.length > 0 && evidence.some((place) => same(place, claim.place)),
  })
  const ofPlace = (place: PlaceView) => ({ key: placeKey(place), place, alsoResolves: false })
  const [first, second] = orderedClaims(conflict)
  const groups: EvidenceGroup[] = [
    // „Ursprünglich“ ist nur belegt, wenn eine Textstelle die Ablösung zeigt.
    ...(lost && conflict.status === 'aufgelöst'
      ? [
          { role: 'ursprünglich' as const, passages: [ofClaim(first)] },
          { role: 'konkurrierend' as const, passages: [ofClaim(second)] },
        ]
      : [{ role: 'aussagen' as const, passages: [ofClaim(first), ofClaim(second)] }]),
    { role: 'auflösung', passages: resolving.map(ofPlace) },
    { role: 'weitere', passages: others.map(ofPlace) },
  ]
  return groups.filter(({ passages }) => passages.length > 0)
}

const isShort = (text: string) => text.length <= 14

/** Beide Werte kurz genug für große Schrift. Gemischt sähe die größere Seite wichtiger aus. */
export const isCompact = ({ claims }: ConflictView) =>
  claims.every((claim) => isShort(figureOf(claim).main))

/**
 * Ergebnis eines aufgelösten Konflikts in einem Satz, nur aus Vorrang und Zustand der Relation.
 * Lange oder gleiche Werte taugen nicht als Name, dann stehen die Dokumente da.
 */
export function resolutionText(conflict: ConflictView, titleOf: TitleOf): string {
  const lost = outranked(conflict)
  if (!lost) return 'Beide Angaben gelten nebeneinander.'
  const won = conflict.claims.find((claim) => claim !== lost) ?? lost
  const values = [figureOf(won).main, figureOf(lost).main]
  const byValue = isCompact(conflict) && values[0] !== values[1]
  const [winner, loser] = byValue
    ? values
    : [`Die Angabe aus „${titleOf(won.place)}“`, `der aus „${titleOf(lost.place)}“`]
  const extent =
    lost.state === 'teilweise überholt'
      ? ', aber nur für einen Teil des Geltungsbereichs oder Zeitraums'
      : ''
  return `${winner} hat Vorrang vor ${loser}${extent}.`
}
