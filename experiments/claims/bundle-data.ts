/** Die Aufrufe zum Einordnen aus Lauf 3, nachgestellt aus der gespeicherten Datenbank. Ohne Modell. */
import { DatabaseSync } from 'node:sqlite'
import {
  type RelateClaim,
  type RelateDocument,
  type RelateDocuments,
  type Similarity,
  selectCandidates,
} from '../../src/claims/candidates.ts'
import type { RelationKind } from '../../src/claims/state.ts'
import { ClaimStore } from '../../src/store/claims.ts'
import { type CheckCase, storedSimilarity } from './check-pairs.ts'
import type { RelateInput } from './relate-format.ts'

/** Eine Aussage mit den Kandidaten, gegen die sie eingeordnet wird: heute ein Aufruf. */
export interface ClassifyTask {
  /** Dokumente nacheinander: Nur Aussagen desselben Laufs und derselben Passage kommen zusammen. */
  run: string
  claim: RelateClaim
  candidates: RelateClaim[]
}

export interface StoredTasks {
  documents: RelateDocuments
  similarity: Similarity
  tasks: ClassifyTask[]
  /** Gespeicherte Relation nach Aussage und Kandidat, nach der Gegenprüfung. */
  stored: Map<string, { id: string; kind: RelationKind }>
  /** Paare aus der erneuten Prüfung früherer Konflikte, nicht aus dem Einordnen. */
  rechecked: number
}

export const pairId = (claim: { id: string }, candidate: { id: string }) =>
  `${claim.id} > ${candidate.id}`

/** Hat nur Relationen aus der vorigen Fassung übernommen, ohne Modellaufruf. */
const COPIED_RUNS = [9]

/**
 * `a` ist die eingeordnete Aussage, außer wenn die Gegenprüfung die Seiten geordnet hat. Über
 * Dokumente hinweg verrät es der Lauf. Im selben Dokument verrät es die Reihenfolge: Die Aussagen
 * kommen nach `seq` an die Reihe, eine schon erledigte war es also nicht. `asTable` lässt diese
 * Korrektur weg, so entstand die Tabelle im Plan.
 */
export function storedTasks(path: string, { asTable = false } = {}): StoredTasks {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const store = new ClaimStore(db)
    const all = (sql: string) => db.prepare(sql).all() as Record<string, string | number>[]
    const documents = new Map<string, RelateDocument>()
    for (const { id } of all('SELECT DISTINCT notebook_id AS id FROM source')) {
      for (const { documentTextId, title, text } of store.documents(String(id))) {
        const passages = store.passages(documentTextId)
        documents.set(documentTextId, { title, date: null, text, passages })
      }
    }
    const runs = all('SELECT id, seq FROM knowledge_run ORDER BY seq')
    const claims = new Map<string, { run: string; order: number; claim: RelateClaim }>()
    for (const { id: run } of runs) {
      for (const claim of store.claimsOfRun(String(run))) {
        claims.set(claim.id, { run: String(run), order: claims.size, claim })
      }
    }
    const copied = new Set(runs.filter((r) => COPIED_RUNS.includes(Number(r.seq))).map((r) => r.id))
    const tasks = new Map<string, ClassifyTask>()
    const stored: StoredTasks['stored'] = new Map()
    let rechecked = 0
    let current = { run: '', order: -1 }
    for (const row of all('SELECT id, run_id, a_id, b_id, kind FROM relation ORDER BY seq')) {
      const run = String(row.run_id)
      if (copied.has(run)) continue
      const [a, b] = [claims.get(String(row.a_id)), claims.get(String(row.b_id))]
      if (!a || !b) throw new Error('Relation ohne Aussage')
      if (a.run !== run && b.run !== run) {
        rechecked++
        continue
      }
      const isDone = (side: typeof a) => run === current.run && side.order < current.order
      const swapped = a.run !== run || (!asTable && b.run === run && isDone(a))
      const [own, other] = swapped ? [b, a] : [a, b]
      if (!asTable) current = { run, order: own.order }
      const task = tasks.get(own.claim.id) ?? { run, claim: own.claim, candidates: [] }
      tasks.set(own.claim.id, task)
      task.candidates.push(other.claim)
      stored.set(pairId(own.claim, other.claim), {
        id: String(row.id),
        kind: row.kind as RelationKind,
      })
    }
    const similarity = storedSimilarity(db)
    // Gespeichert stehen die Paare ohne Bezug zuerst. Diese Reihenfolge verriete die Antwort, deshalb
    // läuft die Auswahl noch einmal. Sie muss dieselben Kandidaten ergeben wie damals.
    const known: { a: string; b: string }[] = []
    for (const task of asTable ? [] : tasks.values()) {
      const { run, claim, candidates } = task
      const order = claims.get(claim.id)?.order ?? 0
      const stock = [...claims.values()]
        .filter((c) => c.run === run || c.order < order)
        .map((c) => ({ ...c.claim, supported: 'ungeprüft' as const }))
      const selected = selectCandidates({ claims: [claim], stock, documents, known, similarity })
      const byId = new Map(candidates.map((c) => [c.id, c]))
      const ordered = selected.flatMap((pair) => byId.get(pair.candidate.id) ?? [])
      if (selected.length !== byId.size || ordered.length !== byId.size) {
        throw new Error(`${claim.id}: Die Auswahl ergibt andere Kandidaten als gespeichert`)
      }
      task.candidates = ordered
      for (const id of byId.keys()) known.push({ a: claim.id, b: id })
    }
    return { documents, similarity, tasks: [...tasks.values()], stored, rechecked }
  } finally {
    db.close()
  }
}

/** Je Passage Gruppen von höchstens `size` Aussagen, in der Reihenfolge des Dokuments. */
export function bundlesOf(tasks: readonly ClassifyTask[], size: number): ClassifyTask[][] {
  const groups = Map.groupBy(tasks, ({ run, claim }) => `${run}:${claim.passageStart}`)
  return [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / size) }, (_, i) =>
      group.slice(i * size, (i + 1) * size),
    ),
  )
}

/**
 * Die Passagen mit den gelabelten Paaren, samt allen ihren Aussagen und den Kandidaten, die sie beim
 * Import Dokument für Dokument bekämen. `missing`: Die Auswahl bietet das Paar nicht an.
 */
export function labelledTasks(
  { documents, claims }: RelateInput,
  pairs: readonly CheckCase[],
  similarity: Similarity,
): { tasks: ClassifyTask[]; pairIds: Map<string, string>; missing: string[] } {
  const all: ClassifyTask[] = []
  const imported: RelateClaim[] = []
  for (const path of documents.keys()) {
    const own = claims.filter((c) => c.documentTextId === path)
    imported.push(...own)
    const selected = selectCandidates({ claims: own, stock: imported, documents, similarity })
    for (const [claim, list] of Map.groupBy(selected, (pair) => pair.claim)) {
      all.push({ run: path, claim, candidates: list.map((pair) => pair.candidate) })
    }
  }
  const offered = new Set(
    all.flatMap(({ claim, candidates }) => candidates.map((c) => pairId(claim, c))),
  )
  const pairIds = new Map<string, string>()
  const missing: string[] = []
  for (const { id, claims: sides } of pairs) {
    const [a, b] = sides
    const found = [pairId(a, b), pairId(b, a)].find((key) => offered.has(key))
    if (found) pairIds.set(id, found)
    else missing.push(id)
  }
  const wanted = new Set(pairIds.values())
  const passageOf = ({ run, claim }: ClassifyTask) => `${run}:${claim.passageStart}`
  const passages = new Set(
    all.filter((t) => t.candidates.some((c) => wanted.has(pairId(t.claim, c)))).map(passageOf),
  )
  return { tasks: all.filter((task) => passages.has(passageOf(task))), pairIds, missing }
}
