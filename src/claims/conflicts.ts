/** Konfliktliste aus Relationen, Entscheidungen und berechnetem Zustand. Reine Funktion. */
import type { ConflictStatus } from '../shared/knowledge.ts'
import type { Decision, Reason, Relation, StateInput, StateResult, Supported } from './state.ts'

export interface Conflict {
  id: string
  status: ConflictStatus
  /** In der Reihenfolge des Bestands. */
  claimIds: [string, string]
  /** null: beide gelten nebeneinander oder der Vorrang ist offen. */
  preferredId: string | null
  /** Relationen, deren Belegstellen den Konflikt auflösen. */
  resolvedBy: string[]
  /** Alles, was der Nutzer mit diesem Konflikt vor sich hat. */
  relationIds: string[]
  decisionId: string | null
}

interface Pair {
  ids: [string, string]
  relations: Relation[]
  decisions: Decision[]
}

const ID_SEPARATOR = '~'

/** Aus den beiden Aussagen, unabhängig von ihrer Reihenfolge. */
export const conflictId = (a: string, b: string) => [a, b].sort().join(ID_SEPARATOR)

export const claimsOfDecision = (d: Decision): readonly [string, string] =>
  d.kind === 'verworfen' ? d.claimIds : [d.preferredId, d.otherId]

export interface RelatedClaim {
  versionId: string
  attribute: string
  supported: Supported
}

/**
 * Ohne Nebenpaare. Widerspricht eine Aussage dem Preis eines Beschlusses, setzt das Modell sie oft
 * auch gegen dessen Datum oder Verbindlichkeit. Das ist derselbe Streit: Steht in der anderen Fassung
 * eine Aussage zum selben Merkmal, zählen die Paare mit anderen Merkmalen nicht. Eine Ablösung fällt
 * nur weg, wenn das Hauptpaar selbst eine ist, sonst ginge die Klärung verloren.
 */
export function mainRelations(
  relations: readonly Relation[],
  claims: ReadonlyMap<string, RelatedClaim>,
): Relation[] {
  const topic = (id: string) => claims.get(id)?.attribute.trim().toLowerCase()
  const isDispute = ({ kind }: Relation) =>
    kind === 'widerspricht' || kind === 'unklar' || kind === 'löst ab'
  const key = (id: string, other: string) => `${id}${ID_SEPARATOR}${claims.get(other)?.versionId}`
  const ends = ({ a, b }: Relation) => [key(a, b), key(b, a)]
  const main = new Map<string, boolean>()
  for (const relation of relations) {
    const { a, b, kind } = relation
    if (!isDispute(relation) || topic(a) !== topic(b)) continue
    if ([a, b].some((id) => claims.get(id)?.supported === 'nein')) continue
    for (const end of ends(relation)) {
      main.set(end, kind === 'löst ab' || (main.get(end) ?? false))
    }
  }
  return relations.filter((relation) => {
    if (!isDispute(relation) || topic(relation.a) === topic(relation.b)) return true
    return (
      !ends(relation).some((end) => main.get(end) ?? false) &&
      !(relation.kind !== 'löst ab' && ends(relation).some((end) => main.has(end)))
    )
  })
}

/**
 * Nur Paare, deren beide Seiten ausgewählt und gestützt sind. Nicht dabei:
 * - Paare, deren beide Seiten eine dritte Aussage abgelöst hat. Dort stehen die Konflikte mit dieser.
 * - Paare, die sich nie widersprachen. `vereinbar` gilt nur als aufgelöst, wenn eine andere
 *   Relation dagegen sprach oder der Beleg aus einem dritten Dokument stammt.
 */
export function findConflicts(
  input: StateInput,
  result: StateResult,
  attributes?: ReadonlyMap<string, Pick<RelatedClaim, 'attribute'>>,
): Conflict[] {
  const order = new Map(input.claims.map((c, i) => [c.id, i]))
  const claims = new Map(input.claims.map((c) => [c.id, c]))
  const topic = (id: string) => attributes?.get(id)?.attribute.trim().toLowerCase()
  const hasEffect = (id: string) => {
    const claim = claims.get(id)
    return !!claim && claim.supported !== 'nein' && input.activeVersionIds.has(claim.versionId)
  }
  const pairs = new Map<string, Pair>()
  const pairOf = (a: string, b: string) => {
    const id = conflictId(a, b)
    const ids: Pair['ids'] = (order.get(a) ?? 0) <= (order.get(b) ?? 0) ? [a, b] : [b, a]
    const pair = pairs.get(id) ?? { ids, relations: [], decisions: [] }
    pairs.set(id, pair)
    return pair
  }
  for (const relation of input.relations) {
    if (relation.kind === 'gleich' || relation.kind === 'ohne Bezug') continue
    if (hasEffect(relation.a) && hasEffect(relation.b)) {
      pairOf(relation.a, relation.b).relations.push(relation)
    }
  }
  for (const decision of input.decisions) {
    const [a, b] = claimsOfDecision(decision)
    if (!decision.revoked && a !== b && hasEffect(a) && hasEffect(b)) {
      pairOf(a, b).decisions.push(decision)
    }
  }

  const reasonsOf = (id: string) => result.claims.get(id)?.reasons ?? []
  const isProven = ({ evidenceVersionIds: ids }: Relation) =>
    ids.length > 0 && ids.every((id) => input.activeVersionIds.has(id))

  function judge({
    ids,
    relations,
    decisions,
  }: Pair): Omit<Conflict, 'id' | 'claimIds' | 'relationIds'> | null {
    const [a, b] = ids
    const about = (id: string, other: string) =>
      reasonsOf(id).filter((r) => r.counterpartId === other)
    const sides = [
      { winner: b, loser: a, reasons: about(a, b) },
      { winner: a, loser: b, reasons: about(b, a) },
    ]
    const has = (reasons: Reason[], ...states: Reason['state'][]) =>
      reasons.find((r) => states.includes(r.state))
    const open = { preferredId: null, resolvedBy: [], decisionId: null }

    const disputed = sides.filter((side) => has(side.reasons, 'umstritten'))
    if (disputed.length === 2) return { ...open, status: 'offen' }

    const decision = decisions.at(-1)
    if (decision) {
      return {
        status: 'entschieden',
        preferredId: decision.kind === 'vorrang' ? decision.preferredId : null,
        resolvedBy: [],
        decisionId: decision.id,
      }
    }
    for (const { winner, reasons } of sides) {
      const reason = has(reasons, 'überholt', 'teilweise überholt')
      if (reason) {
        const resolvedBy = reason.relationIds
        return {
          status: 'aufgelöst',
          preferredId: winner,
          resolvedBy,
          decisionId: null,
        }
      }
    }
    // Nur noch einseitig: Die andere Seite ist durch eine dritte Aussage überholt.
    const [only] = disputed
    if (only) {
      const by = reasonsOf(only.loser).filter((r) => r.state === 'überholt')
      const resolvedBy = by.flatMap((r) => r.relationIds)
      const decisionId = resolvedBy.length > 0 ? null : (by[0]?.decisionIds[0] ?? null)
      const status = decisionId === null ? 'aufgelöst' : 'entschieden'
      return { status, preferredId: only.winner, resolvedBy, decisionId }
    }
    if (sides.some((side) => has(side.reasons, 'zu klären'))) {
      const outdated = ids.some((id) => result.claims.get(id)?.state === 'überholt')
      return outdated ? null : { ...open, status: 'zu klären' }
    }
    const compatible = relations.filter((r) => r.kind === 'vereinbar' && isProven(r))
    const own = ids.map((id) => claims.get(id)?.versionId)
    // Ein Beleg aus einem dritten Dokument klärt nur zwei Werte desselben Merkmals. Bei anderen
    // Merkmalen stand nie ein Streit im Raum, das Modell hat bloß Verträgliches `vereinbar` genannt.
    const sameTopic = !attributes || topic(a) === topic(b)
    // Was nur vorgeschlagen oder abgelehnt ist, widerspricht nicht: Da gab es nichts aufzulösen.
    const clarified =
      relations.some((r) => r.kind === 'unklar') ||
      (ids.every((id) => claims.get(id)?.modality === 'gilt') &&
        (relations.some((r) => r.kind !== 'vereinbar') ||
          (sameTopic &&
            compatible.some((r) => r.evidenceVersionIds.some((id) => !own.includes(id))))))
    if (compatible.length === 0 || !clarified) return null
    return {
      ...open,
      status: 'aufgelöst',
      resolvedBy: compatible.map((r) => r.id).sort(),
    }
  }

  // Wiederholt ein Dokument einen Wert (`gleich`), ist das kein neuer Streit: Sagen B und C beide
  // 62 € und ist A mit 54 € abgelöst, steht ein aufgelöster Konflikt da, nicht zwei. Er bleibt beim ersten Paar und trägt
  // die Relationen aller zusammengelegten.
  const parent = new Map<string, string>()
  const classOf = (id: string): string => {
    const up = parent.get(id) ?? id
    if (up === id) return id
    const top = classOf(up)
    parent.set(id, top)
    return top
  }
  for (const { kind, a, b } of input.relations) {
    if (kind === 'gleich' && hasEffect(a) && hasEffect(b)) parent.set(classOf(a), classOf(b))
  }
  const merged = new Map<string, Conflict>()
  for (const conflict of listed()) {
    const [a, b] = conflict.claimIds.map(classOf)
    const preferred = conflict.preferredId && classOf(conflict.preferredId)
    // Nur aufgelöste: Offene und zu klärende entscheidet der Nutzer Paar für Paar.
    const key =
      a === b || conflict.status !== 'aufgelöst'
        ? conflict.id
        : `${[a, b].sort().join(ID_SEPARATOR)}|${preferred}`
    const first = merged.get(key)
    const union = (x: string[], y: string[]) => [...new Set([...x, ...y])].sort()
    merged.set(
      key,
      first
        ? {
            ...first,
            resolvedBy: union(first.resolvedBy, conflict.resolvedBy),
            relationIds: union(first.relationIds, conflict.relationIds),
          }
        : conflict,
    )
  }
  return [...merged.values()]

  function listed(): Conflict[] {
    return [...pairs]
      .flatMap(([id, pair]): Conflict[] => {
        const verdict = judge(pair)
        if (!verdict) return []
        // Auch die übrigen Gründe beider Seiten: Sie stehen beim Entscheiden in derselben Liste und
        // wären sonst gleich danach „neu“ und damit zu prüfen.
        const relationIds = new Set([
          ...pair.relations.map((r) => r.id),
          ...pair.ids.flatMap((side) =>
            reasonsOf(side).flatMap((r) => (r.state === 'zu klären' ? [] : r.relationIds)),
          ),
          ...pair.decisions.flatMap((d) => result.reviews.get(d.id)?.relationIds ?? []),
        ])
        return [
          {
            id,
            claimIds: pair.ids,
            ...verdict,
            relationIds: [...relationIds].sort(),
          },
        ]
      })
      .sort(
        (x, y) =>
          (order.get(x.claimIds[0]) ?? 0) - (order.get(y.claimIds[0]) ?? 0) ||
          (order.get(x.claimIds[1]) ?? 0) - (order.get(y.claimIds[1]) ?? 0),
      )
  }
}
