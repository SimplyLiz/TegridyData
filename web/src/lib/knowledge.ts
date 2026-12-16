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
} from '../../../src/shared/knowledge.ts'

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

/** Status einer durchsuchbaren Fassung in einer Zeile. */
export function versionStatus(
  version: VersionView,
  { view, error, unsupported }: KnowledgeSource,
): { text: string; tone: 'ruhig' | 'läuft' | 'fehler' } {
  const searchable = 'Durchsuchbar'
  if (version.import.status !== 'durchsuchbar') return { text: '', tone: 'ruhig' }
  if (unsupported || view?.available === false) return { text: searchable, tone: 'ruhig' }
  if (!view)
    return { text: error ? `${searchable}, Wissensstand unbekannt` : searchable, tone: 'ruhig' }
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
    ? { text: `${searchable}, Wissen erschlossen`, tone: 'ruhig' }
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
