/**
 * Baut die Ansichten aus `src/shared/knowledge.ts` aus der Datenbank. Der Zustand wird bei jeder
 * Anfrage berechnet, nie gespeichert. Alles liest ohne await und damit auf einem festen Stand.
 */
import { runningLines } from '../import/running-lines.ts'
import type { NotebookView } from '../shared/api.ts'
import type {
  ClaimView,
  ConflictView,
  DecisionView,
  DiffEntry,
  KnowledgeDiffView,
  KnowledgeRunView,
  KnowledgeView,
  PlaceView,
} from '../shared/knowledge.ts'
import type {
  Evidence,
  KnowledgeRun,
  StoredClaim,
  StoredDecision,
  StoredRelation,
  StoredSnapshot,
} from '../store/claims.ts'
import type { Store, VersionRow } from '../store/store.ts'
import { type Conflict, conflictId, findConflicts, mainRelations } from './conflicts.ts'
import { knowledgeDiff, pairVersions, sameTopic, type VersionPairs } from './diff.ts'
import { computeStates, type StateInput, type StateResult } from './state.ts'

const isPending = ({ status }: KnowledgeRun) => status === 'wartet' || status === 'laeuft'

/**
 * Ohne eingerichtetes Modell arbeitet niemand an offenen Läufen: Die Oberfläche fragte sonst für
 * immer nach, und „Wiederholen“ hätte keine Wirkung.
 */
function toRunView(run: KnowledgeRun | null, available: boolean): KnowledgeRunView | null {
  if (!run || (!available && isPending(run))) return null
  const { versionId, step, status, done, total, error, durationMs } = run
  const retryable = available && run.retryable
  return { versionId, step, status, done, total, error, retryable, durationMs }
}

/** Letzter Lauf einer Fassung. null: keiner, oder ohne Modell geht er nicht weiter. */
export const runView = (store: Store, versionId: string, available: boolean) =>
  toRunView(store.claims.latestRun(versionId), available)

/** Wissen eines Notebooks, einmal gelesen. */
export interface Knowledge {
  input: StateInput
  claims: Map<string, StoredClaim>
  relations: Map<string, StoredRelation>
  /** Fassung → Quelle. */
  sources: Map<string, string>
  place(evidence: Evidence): PlaceView | null
}

export function readKnowledge(store: Store, notebookId: string): Knowledge {
  const { claims: db } = store
  const documents = new Map(db.documents(notebookId).map((d) => [d.documentTextId, d]))
  const boxes = new Map<string, { page: number; end: number }[]>()
  // Nicht `pageAt`: Das läse die Boxen des Dokuments für jede Aussage neu.
  const pageOf = (documentTextId: string, position: number) => {
    const known = boxes.get(documentTextId) ?? store.documentText(documentTextId)?.boxes ?? []
    boxes.set(documentTextId, known)
    return known.find((box) => box.end > position)?.page ?? null
  }
  const claims = new Map(db.claimsOfNotebook(notebookId).map((c) => [c.id, c]))
  const input = db.stateInput(notebookId)
  return {
    input: { ...input, relations: mainRelations(input.relations, claims) },
    claims,
    relations: new Map(db.relationsOfNotebook(notebookId).map((r) => [r.id, r])),
    sources: new Map([...documents.values()].map((d) => [d.versionId, d.sourceId])),
    place({ documentTextId, start, end }) {
      const document = documents.get(documentTextId)
      if (!document) return null
      const { sourceId, versionId, title, kind, text } = document
      const page = pageOf(documentTextId, start)
      const quoted = text.slice(start, end)
      return { sourceId, versionId, documentTextId, title, kind, page, start, end, quoted }
    },
  }
}

export type ClaimViews = (id: string) => ClaimView

export function claimViews(knowledge: Knowledge, states: StateResult): ClaimViews {
  return (id) => {
    const claim = knowledge.claims.get(id)
    const place = claim && knowledge.place(claim)
    const state = states.claims.get(id)?.state
    if (!claim || !place || !state) throw new Error(`Aussage ${id} fehlt im Bestand`)
    const { subject, attribute, value, unit, basis, negated, modality, scope, period } = claim
    return {
      id,
      subject,
      attribute,
      value,
      unit,
      basis,
      negated,
      modality,
      scope,
      period,
      supported: claim.supported,
      place,
      active: knowledge.input.activeVersionIds.has(claim.versionId),
      state,
    }
  }
}

export function toConflictView(
  knowledge: Knowledge,
  conflict: Conflict,
  claimView: ClaimViews,
): ConflictView {
  const { id, status, claimIds, preferredId, relationIds, decisionId } = conflict
  const [a, b] = claimIds
  const isOpen = status === 'offen' || status === 'zu klären'
  const asked = [...knowledge.relations.values()].findLast(
    (r) => r.question !== null && conflictId(r.a, r.b) === id,
  )
  const places = conflict.resolvedBy
    .flatMap((relationId) => knowledge.relations.get(relationId)?.evidence ?? [])
    .flatMap((evidence) => knowledge.place(evidence) ?? [])
  const evidence = new Map(places.map((p) => [`${p.documentTextId} ${p.start} ${p.end}`, p]))
  return {
    id,
    status,
    claims: [claimView(a), claimView(b)],
    preferredId,
    question: isOpen ? (asked?.question ?? null) : null,
    evidence: [...evidence.values()],
    relationIds,
    decisionId,
  }
}

/** Nachfolgerinnen einer Aussage. null: Ihre Fassung gilt noch, oder keine neuere ist ausgewählt. */
type Successors = (claim: StoredClaim) => ReadonlySet<string> | null

/**
 * Folgt der Zuordnung des Diffs von Fassung zu Fassung. Kennt sie kein Gegenstück, bleibt die Menge
 * leer: Geraten wird nicht.
 */
function successorsIn(store: Store, { input, claims, relations, sources }: Knowledge): Successors {
  const { activeVersionIds } = input
  const usable = Map.groupBy(
    [...claims.values()].filter((c) => c.supported !== 'nein'),
    (c) => c.versionId,
  )
  const known = new Map<string, VersionPairs>()
  const pairsOf = (versionId: string, previousId: string) => {
    const key = `${versionId} ${previousId}`
    const pairs =
      known.get(key) ??
      pairVersions(
        (usable.get(versionId) ?? []).filter((c) => c.reconciled),
        usable.get(previousId) ?? [],
        [...relations.values()],
      )
    known.set(key, pairs)
    return pairs
  }
  /** Alle Fassungen nach `from` bis `to`, älteste zuerst. null: `to` ist nicht neuer. */
  const versionsBetween = (from: string, to: string): string[] | null => {
    const path: string[] = []
    for (let id: string | undefined = to; id !== undefined; id = store.previousVersion(id)?.id) {
      if (id === from) return path
      path.unshift(id)
    }
    return null
  }
  return (claim) => {
    if (activeVersionIds.has(claim.versionId)) return null
    const sourceId = sources.get(claim.versionId)
    const paths = [...activeVersionIds]
      .filter((id) => sources.get(id) === sourceId)
      .flatMap((id) => {
        const path = versionsBetween(claim.versionId, id)
        return path ? [path] : []
      })
    if (paths.length === 0) return null
    const result = new Set<string>()
    for (const path of paths) {
      let previousId = claim.versionId
      let ids = new Set([claim.id])
      for (const versionId of path) {
        const { same, changed } = pairsOf(versionId, previousId)
        const pairs = [...[...same].flatMap(([id, olds]) => olds.map((o) => [id, o])), ...changed]
        ids = new Set(pairs.flatMap(([id, old]) => (id && old && ids.has(old) ? [id] : [])))
        previousId = versionId
      }
      for (const id of ids) result.add(id)
    }
    return result
  }
}

/** Was heute für eine Seite der Entscheidung steht. Nur ein Vorschlag an den Nutzer. */
function counterpart(
  knowledge: Knowledge,
  successors: Successors,
  side: StoredSnapshot,
): { replaced: boolean; matches(view: ClaimView): boolean } {
  const claim = knowledge.claims.get(side.id)
  // Neu erschlossen oder gelöscht: Von der Aussage ist nur der Schnappschuss übrig.
  if (!claim) {
    return {
      replaced: true,
      matches: (view) => view.place.sourceId === side.sourceId && sameTopic(view, side),
    }
  }
  const ids = successors(claim)
  return ids
    ? { replaced: true, matches: (view) => ids.has(view.id) }
    : { replaced: false, matches: (view) => view.id === side.id }
}

function toDecisionView(
  knowledge: Knowledge,
  states: StateResult,
  conflicts: readonly ConflictView[],
  successors: Successors,
  { id, kind, sides, reason, createdAt, revoked }: StoredDecision,
): DecisionView {
  const [first, second] = sides
  const snapshot = ({ sourceId: _, ...rest }: StoredSnapshot) => rest
  const review = (): DecisionView['review'] => {
    if (revoked) return null
    const x = counterpart(knowledge, successors, first)
    const y = counterpart(knowledge, successors, second)
    if (x.replaced || y.replaced) {
      const candidates = conflicts.flatMap((conflict): ConflictView[] => {
        const { status, claims } = conflict
        const [a, b] = claims
        if (status !== 'offen' && status !== 'zu klären') return []
        if (x.matches(a) && y.matches(b)) return [conflict]
        // In der Reihenfolge der Entscheidung, sonst wüsste niemand, welche Seite Vorrang hatte.
        return x.matches(b) && y.matches(a) ? [{ ...conflict, claims: [b, a] }] : []
      })
      return { cause: 'Aussage ersetzt', candidates }
    }
    const found = states.reviews.get(id)
    if (!found) return null
    const news = new Set(found.relationIds)
    const own = conflictId(first.id, second.id)
    const candidates = conflicts.filter(
      (c) =>
        c.relationIds.some((relationId) => news.has(relationId)) ||
        // Widersprechen sich Entscheidungen, gibt es keine neue Relation, nur den eigenen Konflikt.
        (found.decisionIds.length > 0 && c.id === own),
    )
    return { cause: 'neue Relation', candidates }
  }
  return {
    id,
    kind,
    claims: [snapshot(first), snapshot(second)],
    reason,
    createdAt,
    revoked,
    review: review(),
  }
}

/** `available`: Ein Modell zum Erschließen ist eingerichtet. */
export function knowledgeView(
  store: Store,
  { id: notebookId, revision }: Pick<NotebookView, 'id' | 'revision'>,
  available: boolean,
): KnowledgeView {
  const knowledge = readKnowledge(store, notebookId)
  const states = computeStates(knowledge.input)
  const claimView = claimViews(knowledge, states)
  const successors = successorsIn(store, knowledge)
  const conflicts = findConflicts(knowledge.input, states, knowledge.claims).map((conflict) =>
    toConflictView(knowledge, conflict, claimView),
  )
  return {
    revision,
    runs: store.claims.latestRuns(notebookId).flatMap((run) => toRunView(run, available) ?? []),
    claims: [...knowledge.claims.keys()].map(claimView),
    conflicts,
    decisions: store.claims
      .decisions(notebookId)
      .map((decision) => toDecisionView(knowledge, states, conflicts, successors, decision)),
    available,
  }
}

/**
 * Bestand ohne und mit dieser Fassung, unabhängig davon, was gerade ausgewählt ist: Ohne sie gilt die
 * vorige. Die bleibt nur dann auch im zweiten Bestand, wenn der Nutzer beide ausgewählt hat. Weitere
 * Fassungen derselben Quelle zählen nicht mit.
 */
function stocks(
  active: ReadonlySet<string>,
  siblings: ReadonlySet<string>,
  own: string,
  previous: string | null,
) {
  const others = [...active].filter((id) => !siblings.has(id))
  const both = previous !== null && active.has(own) && active.has(previous)
  return {
    others: new Set(others),
    before: new Set([...others, ...(previous === null ? [] : [previous])]),
    after: new Set([...others, own, ...(both ? [previous] : [])]),
  }
}

export function knowledgeDiffView(
  store: Store,
  version: VersionRow,
  available: boolean,
): KnowledgeDiffView {
  const { claims: db } = store
  const knowledge = readKnowledge(store, version.notebookId)
  const { input } = knowledge
  const previousId = store.previousVersion(version.id)?.id ?? null
  const siblings = new Set(
    db
      .documents(version.notebookId)
      .filter((d) => d.sourceId === version.sourceId)
      .map((d) => d.versionId),
  )
  const { others, before, after } = stocks(input.activeVersionIds, siblings, version.id, previousId)

  // Der Diff meldet, was die Dokumente sagen, nicht was der Nutzer entschieden hat.
  const judge = (activeVersionIds: ReadonlySet<string>) => {
    const stock: StateInput = { ...input, activeVersionIds, decisions: [] }
    const states = computeStates(stock)
    return {
      conflicts: findConflicts(stock, states, knowledge.claims),
      claimView: claimViews(knowledge, states),
    }
  }
  const without = judge(before)
  const within = judge(after)

  const usable = [...knowledge.claims.values()].filter((c) => c.supported !== 'nein')
  const own = usable.filter((c) => c.versionId === version.id && c.reconciled)
  const previous = usable.filter((c) => c.versionId === previousId)
  const relations = [...knowledge.relations.values()]
  const items = knowledgeDiff({
    own,
    previous,
    others: usable.filter((c) => others.has(c.versionId) && c.reconciled),
    relations,
    before: without.conflicts,
    after: within.conflicts,
    missing: rechecksOf(store, version.id, previousId, () => {
      const missing = new Set(pairVersions(own, previous, relations).missing)
      return previous.filter((c) => missing.has(c.id))
    }),
  })

  const conflicts = new Map(within.conflicts.map((c) => [c.id, c]))
  const entries = items.map((item): DiffEntry => {
    const conflict = item.conflictId === null ? undefined : conflicts.get(item.conflictId)
    const isOwn =
      item.before !== null && knowledge.claims.get(item.before)?.versionId === version.id
    return {
      kind: item.kind,
      // Was vorher dastand, zeigt den Zustand von vorher: Ein noch gültiger alter Preis gälte sonst
      // als umstritten. Aussagen dieser Fassung gab es vorher nicht.
      before: item.before === null ? null : (isOwn ? within : without).claimView(item.before),
      after: item.after === null ? null : within.claimView(item.after),
      conflict: conflict ? toConflictView(knowledge, conflict, within.claimView) : null,
    }
  })
  return {
    versionId: version.id,
    title: version.title,
    run: runView(store, version.id, available),
    entries,
    affectedAnswers: affectedAnswers(store, version.notebookId, input, before, after),
  }
}

/** Ergebnis der gezielten Prüfung je fehlender Aussage. null, solange eine der Fassungen nicht fertig ist. */
function rechecksOf(
  store: Store,
  versionId: string,
  previousId: string | null,
  missing: () => StoredClaim[],
): Map<string, 'ja' | 'nein' | 'unklar'> | null {
  const { claims } = store
  const run = claims.currentRun(versionId)
  if (run?.status !== 'fertig') return null
  if (previousId === null) return new Map()
  const previousRun = claims.currentRun(previousId)
  if (previousRun?.status !== 'fertig') return null
  const results = claims.rechecks(run.id)
  const document = store.documentText(previousRun.documentTextId)
  const ignored = document ? runningLines(document.text, document.boxes) : []
  for (const { id, start, end } of missing()) {
    // Kopf- und Fußzeilen prüft die Warteschlange nicht, dort steht kein Wissen. Sie fehlen nicht.
    if (!results.has(id) && ignored.some((line) => start < line.end && line.start < end)) {
      results.set(id, 'ja')
    }
  }
  return results
}

/**
 * Antworten, die eine Aussage zitieren, deren Zustand diese Fassung geändert hat. Hier zählen die
 * Entscheidungen mit, wie beim Antworten. Wer den neuen Zustand schon kannte, ist nicht betroffen.
 */
function affectedAnswers(
  store: Store,
  notebookId: string,
  input: StateInput,
  before: ReadonlySet<string>,
  after: ReadonlySet<string>,
): KnowledgeDiffView['affectedAnswers'] {
  const without = computeStates({ ...input, activeVersionIds: before }).claims
  const within = computeStates({ ...input, activeVersionIds: after }).claims
  const affected = new Set<string>()
  for (const [answerId, { cited }] of store.claims.answerTraces({ notebookId })) {
    const isAffected = cited.some(({ claimId, state }) => {
      const now = within.get(claimId)?.state
      return now !== undefined && now !== without.get(claimId)?.state && now !== state
    })
    if (isAffected) affected.add(answerId)
  }
  if (affected.size === 0) return []
  return store.chats(notebookId).flatMap((chat) =>
    store
      .answers(chat.id)
      .filter((answer) => affected.has(answer.id))
      .map(({ id, question }) => ({ answerId: id, chatId: chat.id, question })),
  )
}
