/** Wissens-Diff nach 5.4. Reine Funktionen. */
import type { DiffKind } from '../shared/knowledge.ts'
import { type Conflict, conflictId } from './conflicts.ts'
import type { ExtractedClaim } from './extract.ts'
import type { RelationKind } from './state.ts'

export type DiffClaim = Pick<ExtractedClaim, 'subject' | 'attribute'> & { id: string }

export interface DiffRelation {
  a: string
  b: string
  kind: RelationKind
}

type Topic = Pick<DiffClaim, 'subject' | 'attribute'>

/** 2: gleicher Gegenstand und gleiches Merkmal, 1: eins davon, 0: keins. Ohne Deutung. */
function topicScore(a: Topic, b: Topic): number {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  return (
    Number(normalize(a.subject) === normalize(b.subject)) +
    Number(normalize(a.attribute) === normalize(b.attribute))
  )
}

/** Gleicher Gegenstand oder gleiches Merkmal. */
export const sameTopic = (a: Topic, b: Topic): boolean => topicScore(a, b) > 0

/** Je früher, desto eher ist die alte Aussage bei gleichem Thema die Vorgängerin der neuen. */
const CHANGE: RelationKind[] = ['löst ab', 'widerspricht', 'unklar', 'vereinbar']

function neighbors(relations: readonly DiffRelation[]): Map<string, Map<string, RelationKind[]>> {
  const result = new Map<string, Map<string, RelationKind[]>>()
  for (const { a, b, kind } of relations) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const own = result.get(from) ?? new Map<string, RelationKind[]>()
      result.set(from, own)
      own.set(to, [...(own.get(to) ?? []), kind])
    }
  }
  return result
}

export interface VersionPairs {
  /** Neue Aussage → gleiche der vorigen Fassung. */
  same: Map<string, string[]>
  /** Neue Aussage → Vorgängerin mit anderem Inhalt. */
  changed: Map<string, string>
  /** Aussagen der vorigen Fassung ohne Gegenstück. */
  missing: string[]
}

/**
 * Ordnet die Aussagen zweier Fassungen nach den Relationen des Abgleichs zu. `vereinbar` und
 * `unklar` zählen nur bei gleichem Thema als Änderung: „54 € für 2026“ und „62 € für 2027“
 * widersprechen sich nicht, trotzdem hat die neue Fassung die Angabe geändert.
 */
export function pairVersions(
  own: readonly DiffClaim[],
  previous: readonly DiffClaim[],
  relations: readonly DiffRelation[],
): VersionPairs {
  const related = neighbors(relations)
  const kindsOf = (a: string, b: string) => related.get(a)?.get(b) ?? []
  const same = new Map<string, string[]>()
  for (const { id } of own) {
    const equal = previous.filter((p) => kindsOf(id, p.id).includes('gleich')).map((p) => p.id)
    if (equal.length > 0) same.set(id, equal)
  }
  const kept = new Set([...same.values()].flat())
  const gone = previous.filter((p) => !kept.has(p.id))
  const edges = own
    .filter(({ id }) => !same.has(id))
    .flatMap((claim) =>
      gone.map((p) => {
        const ranks = kindsOf(claim.id, p.id).map((kind) => CHANGE.indexOf(kind))
        const rank = Math.min(...ranks.filter((r) => r >= 0))
        return { from: claim.id, to: p.id, rank, topic: topicScore(claim, p) }
      }),
    )
    .filter(({ rank }) => rank !== Infinity)
    .sort((x, y) => y.topic - x.topic || x.rank - y.rank)

  const changed = new Map<string, string>()
  /** Die besten Paare zuerst, möglichst jede alte Aussage nur einmal. */
  function assign(candidates: typeof edges) {
    const taken = new Set<string>()
    for (const { from, to } of candidates) {
      if (changed.has(from) || taken.has(to)) continue
      changed.set(from, to)
      taken.add(to)
    }
    for (const { from, to } of candidates) if (!changed.has(from)) changed.set(from, to)
  }
  // Erst Ablösung und Widerspruch. Zeilen einer Preistabelle sind untereinander nur verträglich:
  // Eine andere Zeile ist keine Vorgängerin, solange eine Aussage genau diese ändert.
  const isFirm = ({ rank }: { rank: number }) => rank < CHANGE.indexOf('unklar')
  const firm = edges.filter(isFirm)
  assign(firm)
  const replaced = new Set(firm.map((e) => e.to))
  assign(edges.filter((e) => !isFirm(e) && e.topic > 0 && !replaced.has(e.to)))

  // Was nur verträglich und niemandes Vorgängerin ist, fehlt: Ob es entfallen ist, klärt die Prüfung.
  const covered = new Set([...replaced, ...changed.values()])
  const missing = gone.map((p) => p.id).filter((id) => !covered.has(id))
  return { same, changed, missing }
}

export interface DiffItem {
  kind: DiffKind
  before: string | null
  after: string | null
  conflictId: string | null
}

export interface DiffInput {
  /** Schon abgeglichene Aussagen dieser Fassung. */
  own: readonly DiffClaim[]
  /** Aussagen der vorigen Fassung, leer ohne Vorgängerin. */
  previous: readonly DiffClaim[]
  /** Ausgewählte Aussagen anderer Quellen. */
  others: readonly DiffClaim[]
  relations: readonly DiffRelation[]
  /** Konflikte ohne Entscheidungen des Nutzers, im Bestand ohne und mit dieser Fassung. */
  before: readonly Conflict[]
  after: readonly Conflict[]
  /** Fehlende Aussagen, je mit dem Ergebnis der gezielten Prüfung. null: Lauf noch nicht fertig. */
  missing: ReadonlyMap<string, 'ja' | 'nein' | 'unklar'> | null
}

/**
 * Gemeldet wird, was die Dokumente sagen, nicht was der Nutzer entschieden hat. Eine Aussage, die
 * schon in der vorigen Fassung stand, ergibt nichts, ebenso ein Konflikt, den es mit ihr schon gab.
 */
export function knowledgeDiff(input: DiffInput): DiffItem[] {
  const { own, previous, others, relations } = input
  const { same, changed, missing } = pairVersions(own, previous, relations)
  const isOwn = new Set(own.map((c) => c.id))
  const isPrevious = new Set(previous.map((c) => c.id))
  /** Beide Fassungen ausgewählt: Was sich zwischen ihnen unterscheidet, heißt `geändert`. */
  const isBetweenVersions = ({ claimIds: [a, b] }: Conflict) =>
    (isOwn.has(a) && isPrevious.has(b)) || (isOwn.has(b) && isPrevious.has(a))

  const statusBefore = new Map(input.before.map((c) => [c.id, c]))
  const isKnown = ({ claimIds: [a, b], status, preferredId }: Conflict) => {
    const formerly = (id: string) => (isOwn.has(id) ? (same.get(id) ?? []) : [id])
    return formerly(a).some((x) =>
      formerly(b).some((y) => {
        const conflict = statusBefore.get(conflictId(x, y))
        const preferred = preferredId === null ? null : preferredId === a ? x : y
        return conflict?.status === status && conflict.preferredId === preferred
      }),
    )
  }
  const conflicts: DiffItem[] = []
  const inConflict = new Set<string>()
  for (const conflict of input.after) {
    if (conflict.status === 'zu klären' || isBetweenVersions(conflict) || isKnown(conflict))
      continue
    const [first, second] = conflict.claimIds
    // Die Aussage dieser Fassung steht als „nachher“.
    const [a, b] = isOwn.has(first) && !isOwn.has(second) ? [second, first] : [first, second]
    const { preferredId } = conflict
    for (const id of [a, b]) inConflict.add(id)
    if (conflict.status === 'offen') {
      conflicts.push({ kind: 'widerspricht', before: a, after: b, conflictId: conflict.id })
    } else {
      // Gehört keine Seite dieser Fassung, hat sie einen fremden Konflikt geklärt.
      const supersedes = preferredId !== null && (isOwn.has(a) || isOwn.has(b))
      const after = preferredId ?? b
      conflicts.push({
        kind: supersedes ? 'löst ab' : 'klärt',
        before: after === a ? b : a,
        after,
        conflictId: conflict.id,
      })
    }
  }

  const related = neighbors(relations)
  const claims = own.flatMap(({ id }): DiffItem[] => {
    if (same.has(id)) return []
    const predecessor = changed.get(id)
    if (predecessor) {
      return [{ kind: 'geändert', before: predecessor, after: id, conflictId: null }]
    }
    if (inConflict.has(id)) return []
    const equal = others.find((o) => related.get(id)?.get(o.id)?.includes('gleich'))
    return equal
      ? [{ kind: 'bestätigt', before: equal.id, after: id, conflictId: null }]
      : [{ kind: 'neu', before: null, after: id, conflictId: null }]
  })
  const gone = missing.flatMap((id): DiffItem[] => {
    if (input.missing === null) return []
    // Ohne Ergebnis ist die Prüfung ausgefallen. Dann verschwindet die Aussage nicht still.
    const result = input.missing.get(id)
    if (result === 'ja') return []
    const kind = result === 'nein' ? 'entfallen' : 'nicht erneut gefunden'
    return [{ kind, before: id, after: null, conflictId: null }]
  })
  return [...conflicts, ...claims, ...gone]
}
