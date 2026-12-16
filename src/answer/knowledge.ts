/**
 * Was Antworten über Konflikte wissen: der Zusatz für das Modell, die Spur beim Speichern und der
 * heutige Zustand beim Lesen. `outdated` wird immer berechnet und nie gespeichert.
 */
import type { Conflict } from '../claims/conflicts.ts'
import type { KnowledgeState } from '../claims/knowledge-state.ts'
import type { State } from '../claims/state.ts'
import type { AnswerSegment, AnswerView } from '../shared/api.ts'
import type { AnswerKnowledge } from '../shared/knowledge.ts'
import type { AnswerTrace, Evidence } from '../store/claims.ts'
import type { StoredPassage } from '../store/store.ts'
import type { ConflictNote } from './model.ts'

/** Mehr verdrängt die gefundenen Passagen. Die Oberfläche zeigt trotzdem alle Konflikte. */
export const MAX_CONFLICTS = 5

const overlaps = (a: Evidence, b: Evidence) =>
  a.documentTextId === b.documentTextId && a.start < b.end && b.start < a.end
const contains = (outer: Evidence, inner: Evidence) =>
  outer.documentTextId === inner.documentTextId &&
  outer.start <= inner.start &&
  inner.end <= outer.end

const range = ({ documentTextId, start, end }: Evidence): Evidence => ({
  documentTextId,
  start,
  end,
})

/** Aussagen an dieser Stelle. Was seine Passage nicht stützt, zählt nicht. */
const claimsAt = (knowledge: KnowledgeState, place: Evidence) =>
  [...knowledge.claims.values()].filter((c) => c.supported !== 'nein' && overlaps(c, place))

const citationsOf = (segments: AnswerSegment[]) => segments.flatMap((s) => s.citations)

/** `knowledge` ist der Stand, auf dem die Antwort beruht, nicht der beim Speichern. */
export function traceOf(
  knowledge: KnowledgeState,
  found: readonly StoredPassage[],
  segments: AnswerSegment[],
): AnswerTrace {
  return {
    found: found.map(range),
    cited: citationsOf(segments).flatMap(({ id, documentTextId, start, end }) =>
      documentTextId === null
        ? []
        : claimsAt(knowledge, { documentTextId, start, end }).map((claim) => ({
            citationId: id,
            claimId: claim.id,
            state: knowledge.stateOf(claim.id),
          })),
    ),
  }
}

/** Ein abgeschlossener Abgleich ohne Fund ändert an der Antwort nichts. */
const isNeutral = (state: State) =>
  state === 'noch nicht abgeglichen' || state === 'kein Widerspruch bekannt'
const sameState = (a: State, b: State) => a === b || (isNeutral(a) && isNeutral(b))
const notable = (states: State[]) =>
  [...new Set(states.filter((s) => !isNeutral(s)))].sort().join('|')

/**
 * Eine Aussage, die beim Antworten noch nicht erschlossen war, galt als unauffällig. Hat ein neuer
 * Lauf die Aussagen ersetzt, haben sie neue IDs; dann zählt, ob dort dieselben Zustände stehen.
 */
function isProofChanged(
  knowledge: KnowledgeState,
  segments: AnswerSegment[],
  trace: AnswerTrace | undefined,
): boolean {
  return citationsOf(segments).some(({ id, documentTextId, start, end }) => {
    if (documentTextId === null || !knowledge.isActive(documentTextId)) return true
    const today = claimsAt(knowledge, { documentTextId, start, end })
    const before = new Map(
      trace?.cited.filter((c) => c.citationId === id).map((c) => [c.claimId, c.state]),
    )
    const added: State[] = []
    for (const claim of today) {
      const state = knowledge.stateOf(claim.id)
      const old = before.get(claim.id)
      if (old === undefined) added.push(state)
      else if (!sameState(old, state)) return true
      before.delete(claim.id)
    }
    return notable([...before.values()]) !== notable(added)
  })
}

/**
 * Nicht die Revision des Notebooks: Die steigt auch, wenn das Erschließen im Hintergrund fertig wird,
 * und dann hat sich an den Quellen nichts geändert.
 */
const isSameSelection = (active: ReadonlySet<string>, versionIds: readonly string[]) =>
  active.size === versionIds.length && versionIds.every((id) => active.has(id))

/**
 * Zusatz einer fertigen oder abgebrochenen Antwort. Eine leere Konfliktliste heißt nur „keiner
 * bekannt“; wie weit der Abgleich ist, steht in `KnowledgeView.runs`. Ohne Modell zum Erschließen
 * (`available` false) fehlt der Zusatz deshalb, außer es ist aus früheren Läufen etwas bekannt.
 */
export function answerKnowledge(
  knowledge: KnowledgeState,
  answer: AnswerView,
  trace: AnswerTrace | undefined,
  { versionIds, available }: { versionIds: readonly string[]; available: boolean },
): AnswerKnowledge | undefined {
  if (answer.status === 'wird_erzeugt' || answer.status === 'wird_geprueft') return undefined
  // Nur zitierte Stellen: Die Suche liefert auch Passagen, die mit der Frage nichts zu tun haben.
  const touched = new Set(
    citationsOf(answer.segments).flatMap(({ documentTextId, start, end }) =>
      documentTextId === null
        ? []
        : claimsAt(knowledge, { documentTextId, start, end }).map((c) => c.id),
    ),
  )
  const conflicts = knowledge.conflicts
    .filter((conflict) => conflict.claimIds.some((id) => touched.has(id)))
    .map((conflict) => knowledge.conflictView(conflict))
  const outdated = isProofChanged(knowledge, answer.segments, trace)
    ? 'beleg'
    : !isSameSelection(knowledge.activeVersionIds, versionIds)
      ? 'bestand'
      : 'nein'
  if (!available && conflicts.length === 0 && outdated !== 'beleg') return undefined
  return { conflicts, outdated }
}

export interface ConflictContext {
  /** Gegenstellen und Belegstellen, die die Suche nicht gefunden hat. */
  passages: StoredPassage[]
  /** Nummern zählen über die gefundenen und diese Passagen hinweg. */
  notes: ConflictNote[]
}

/**
 * Nach 5.3 genau ein Schritt, keine Schleife: Gegenstelle und Belegstelle zu den gefundenen
 * Passagen. null ohne offenen oder aufgelösten Konflikt, dann bleibt der Prompt, wie er ist.
 * `zu klären` reicht nicht, denn das ist nur ein Hinweis auf eine verträgliche Lesart.
 */
export function conflictContext(
  knowledge: KnowledgeState,
  found: readonly StoredPassage[],
  all: readonly StoredPassage[],
): ConflictContext | null {
  const claimOf = (id: string) => knowledge.claims.get(id) as Evidence
  /** Beste Fundstelle, die eine Seite des Konflikts enthält. */
  const rank = ({ claimIds }: Conflict) =>
    found.findIndex((hit) => claimIds.some((id) => overlaps(claimOf(id), hit)))
  const relevant = knowledge.conflicts
    .filter((conflict) => conflict.status !== 'zu klären' && rank(conflict) >= 0)
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_CONFLICTS)

  const passages: StoredPassage[] = []
  /** Nummer der Passage mit dieser Stelle, notfalls kommt sie dazu. */
  function numberOf(place: Evidence): number[] {
    const given = [...found, ...passages]
    const at = given.findIndex((p) => contains(p, place))
    if (at >= 0) return [at]
    const whole = all.find((p) => contains(p, place))
    const parts = whole ? [whole] : all.filter((p) => overlaps(p, place))
    return parts.map((part) => {
      const known = given.findIndex((p) => p.id === part.id)
      return known >= 0 ? known : found.length + passages.push(part) - 1
    })
  }
  const notes = relevant.flatMap((conflict): ConflictNote[] => {
    const { status, preferredId } = conflict
    if (status === 'zu klären') return []
    const side = (id: string) => {
      const { place, state } = knowledge.claimView(id)
      return { passages: numberOf(place), quoted: place.quoted, state }
    }
    const [a, b] = conflict.claimIds
    // Die Aussage mit Vorrang steht vorn.
    const sides: ConflictNote['sides'] = preferredId === b ? [side(b), side(a)] : [side(a), side(b)]
    if (sides.some((s) => s.passages.length === 0)) return []
    const evidence = [...new Set(knowledge.evidenceOf(conflict).flatMap(numberOf))]
    return [{ status, sides, hasPriority: preferredId !== null, evidence }]
  })
  return notes.length > 0 ? { passages, notes } : null
}
