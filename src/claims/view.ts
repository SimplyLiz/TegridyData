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
import { type Conflict, conflictId, findConflicts } from './conflicts.ts'
import { knowledgeDiff, pairVersions, sameTopic } from './diff.ts'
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
  return {
    input: db.stateInput(notebookId),
    claims: new Map(db.claimsOfNotebook(notebookId).map((c) => [c.id, c])),
    relations: new Map(db.relationsOfNotebook(notebookId).map((r) => [r.id, r])),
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

/** Steht die Aussage heute an der Stelle der festgehaltenen? Nur ein Vorschlag an den Nutzer. */
const couldBe = (view: ClaimView, side: StoredSnapshot) =>
  view.id === side.id || (view.place.sourceId === side.sourceId && sameTopic(view, side))

function toDecisionView(
  knowledge: Knowledge,
  states: StateResult,
  conflicts: readonly ConflictView[],
  { id, kind, sides, reason, createdAt, revoked }: StoredDecision,
): DecisionView {
  const [first, second] = sides
  const snapshot = ({ sourceId: _, ...rest }: StoredSnapshot) => rest
  const review = (): DecisionView['review'] => {
    const found = states.reviews.get(id)
    if (revoked || !found) return null
    if (!sides.every((side) => knowledge.claims.has(side.id))) {
      const candidates = conflicts.filter(
        ({ status, claims: [a, b] }) =>
          (status === 'offen' || status === 'zu klären') &&
          ((couldBe(a, first) && couldBe(b, second)) || (couldBe(a, second) && couldBe(b, first))),
      )
      return { cause: 'Aussage ersetzt', candidates }
    }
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
  const conflicts = findConflicts(knowledge.input, states).map((conflict) =>
    toConflictView(knowledge, conflict, claimView),
  )
  return {
    revision,
    runs: store.claims.latestRuns(notebookId).flatMap((run) => toRunView(run, available) ?? []),
    claims: [...knowledge.claims.keys()].map(claimView),
    conflicts,
    decisions: store.claims
      .decisions(notebookId)
      .map((decision) => toDecisionView(knowledge, states, conflicts, decision)),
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
    return { conflicts: findConflicts(stock, states), claimView: claimViews(knowledge, states) }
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
