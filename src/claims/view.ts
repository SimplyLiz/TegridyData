/** Heutiger Wissensstand eines Notebooks, samt der Form, in der ihn die Oberfläche bekommt. */
import type { ClaimView, ConflictView, PlaceView } from '../shared/knowledge.ts'
import type { Evidence, KnowledgeDocument, StoredClaim } from '../store/claims.ts'
import type { Store } from '../store/store.ts'
import { type Conflict, findConflicts } from './conflicts.ts'
import { computeStates, type State } from './state.ts'

export interface KnowledgeState {
  /** Aussagen der maßgeblichen Läufe, auch abgewählter Fassungen, in der Reihenfolge des Bestands. */
  claims: Map<string, StoredClaim>
  stateOf(claimId: string): State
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
  const input = store.claims.stateInput(notebookId)
  const result = computeStates(input)
  const claims = new Map(store.claims.claimsOfNotebook(notebookId).map((c) => [c.id, c]))
  const relations = new Map(store.claims.relationsOfNotebook(notebookId).map((r) => [r.id, r]))
  const documents = new Map(store.claims.documents(notebookId).map((d) => [d.documentTextId, d]))

  function known<T>(map: Map<string, T>, id: string): T {
    const value = map.get(id)
    if (value === undefined) throw new Error(`${id} gehört nicht zum Wissensstand`)
    return value
  }
  const stateOf = (id: string) => known(result.claims, id).state

  function place({ documentTextId, start, end }: Evidence): PlaceView {
    const { sourceId, versionId, title, kind, text }: KnowledgeDocument = known(
      documents,
      documentTextId,
    )
    const page = store.pageAt(documentTextId, start)
    const quoted = text.slice(start, end)
    return { sourceId, versionId, documentTextId, title, kind, page, start, end, quoted }
  }

  function claimView(id: string): ClaimView {
    const claim = known(claims, id)
    const { subject, attribute, value, unit, basis, negated, modality, scope, period } = claim
    return {
      id,
      ...{ subject, attribute, value, unit, basis, negated, modality, scope, period },
      supported: claim.supported,
      place: place(claim),
      active: input.activeVersionIds.has(claim.versionId),
      state: stateOf(id),
    }
  }

  const evidenceOf = ({ resolvedBy }: Conflict) =>
    resolvedBy.flatMap((id) => relations.get(id)?.evidence ?? [])

  return {
    claims,
    stateOf,
    isActive: (id) => documents.get(id)?.selected ?? false,
    conflicts: findConflicts(input, result),
    evidenceOf,
    claimView,
    conflictView(conflict) {
      const [a, b] = conflict.claimIds
      const { id, status, preferredId, relationIds, decisionId } = conflict
      // Auch Relationen mit dritten Aussagen stehen in `relationIds`; deren Fragen gehören nicht hierher.
      const questions = relationIds.flatMap((relationId) => {
        const relation = relations.get(relationId)
        const isOwn = relation && [a, b].includes(relation.a) && [a, b].includes(relation.b)
        return isOwn && relation.question ? [relation.question] : []
      })
      return {
        id,
        status,
        claims: [claimView(a), claimView(b)],
        preferredId,
        question: questions[0] ?? null,
        evidence: evidenceOf(conflict).map(place),
        relationIds,
        decisionId,
      }
    },
  }
}
