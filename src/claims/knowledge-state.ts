/** Heutiger Wissensstand eines Notebooks für Antworten, auf denselben Ansichten wie `view.ts`. */
import type { ClaimView, ConflictView } from '../shared/knowledge.ts'
import type { Evidence, StoredClaim } from '../store/claims.ts'
import type { Store } from '../store/store.ts'
import { type Conflict, findConflicts } from './conflicts.ts'
import { computeStates, type State } from './state.ts'
import { claimViews, readKnowledge, toConflictView } from './view.ts'

export interface KnowledgeState {
  /** Aussagen der maßgeblichen Läufe, auch abgewählter Fassungen, in der Reihenfolge des Bestands. */
  claims: Map<string, StoredClaim>
  stateOf(claimId: string): State
  /** Ausgewählte Fassungen. */
  activeVersionIds: ReadonlySet<string>
  /** Gehört der Dokumenttext zu einer ausgewählten Fassung? false auch, wenn es ihn nicht mehr gibt. */
  isActive(documentTextId: string): boolean
  conflicts: Conflict[]
  /** Belegstellen, die den Konflikt auflösen. */
  evidenceOf(conflict: Conflict): Evidence[]
  claimView(claimId: string): ClaimView
  conflictView(conflict: Conflict): ConflictView
}

/** Liest alles in einem Zug und ohne await, der Stand passt also zusammen. */
export function knowledgeState(store: Store, notebookId: string): KnowledgeState {
  const knowledge = readKnowledge(store, notebookId)
  const { input, claims, relations } = knowledge
  const states = computeStates(input)
  const selected = new Set(
    store.claims
      .documents(notebookId)
      .filter((d) => d.selected)
      .map((d) => d.documentTextId),
  )
  const claimView = claimViews(knowledge, states)
  return {
    claims,
    stateOf(id) {
      const state = states.claims.get(id)?.state
      if (!state) throw new Error(`Aussage ${id} fehlt im Bestand`)
      return state
    },
    activeVersionIds: input.activeVersionIds,
    isActive: (id) => selected.has(id),
    conflicts: findConflicts(input, states, claims),
    evidenceOf: ({ resolvedBy }) => resolvedBy.flatMap((id) => relations.get(id)?.evidence ?? []),
    claimView,
    conflictView: (conflict) => toConflictView(knowledge, conflict, claimView),
  }
}
