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

/** Gleicher Gegenstand oder gleiches Merkmal, ohne Deutung. */
export function sameTopic(
  a: Pick<DiffClaim, 'subject' | 'attribute'>,
  b: Pick<DiffClaim, 'subject' | 'attribute'>,
): boolean {
  const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  return (
    normalize(a.subject) === normalize(b.subject) ||
    normalize(a.attribute) === normalize(b.attribute)
  )
}

/** Je früher, desto eher ist die alte Aussage die Vorgängerin der neuen. */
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
  const changed = new Map<string, string>()
  const covered = new Set<string>()
  for (const claim of own) {
    if (same.has(claim.id)) continue
    const before = previous
      .flatMap((p) => {
        if (kept.has(p.id)) return []
        const ranks = kindsOf(claim.id, p.id).map((kind) => CHANGE.indexOf(kind))
        const rank = Math.min(...ranks.filter((r) => r >= 0))
        const topic = sameTopic(claim, p)
        if (rank === Infinity || (rank >= CHANGE.indexOf('unklar') && !topic)) return []
        return [{ id: p.id, rank, topic }]
      })
      .sort((x, y) => Number(y.topic) - Number(x.topic) || x.rank - y.rank)
    for (const { id } of before) covered.add(id)
    const taken = new Set(changed.values())
    const best = before.find(({ id }) => !taken.has(id)) ?? before[0]
    if (best) changed.set(claim.id, best.id)
  }
  const missing = previous.map((p) => p.id).filter((id) => !kept.has(id) && !covered.has(id))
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
    if (conflict.status === 'zu klären' || isKnown(conflict)) continue
    const [a, b] = conflict.claimIds
    const { preferredId } = conflict
    for (const id of [a, b]) inConflict.add(id)
    if (conflict.status === 'offen') {
      const [before, after] = isOwn.has(a) && !isOwn.has(b) ? [b, a] : [a, b]
      conflicts.push({ kind: 'widerspricht', before, after, conflictId: conflict.id })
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
    const result = input.missing?.get(id)
    if (result === undefined || result === 'ja') return []
    const kind = result === 'nein' ? 'entfallen' : 'nicht erneut gefunden'
    return [{ kind, before: id, after: null, conflictId: null }]
  })
  return [...conflicts, ...claims, ...gone]
}
