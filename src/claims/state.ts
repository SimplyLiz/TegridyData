export type Modality = 'gilt' | 'vorgeschlagen' | 'abgelehnt' | 'hypothetisch'
export type Supported = 'ja' | 'nein' | 'ungeprüft'
export type RelationKind =
  'gleich' | 'vereinbar' | 'widerspricht' | 'löst ab' | 'unklar' | 'ohne Bezug'

export interface Claim {
  id: string
  versionId: string
  modality: Modality
  supported: Supported
  /** Merkmal der Aussage. Fehlt es, gelten zwei Aussagen als zum selben Merkmal. */
  attribute?: string
}

interface RelationBase {
  id: string
  /** Bei `löst ab` die ablösende Aussage, sonst ohne Bedeutung. */
  a: string
  /** Bei `löst ab` die abgelöste Aussage, sonst ohne Bedeutung. */
  b: string
  /** Fassungen, aus denen die Belegstellen der Relation stammen. */
  evidenceVersionIds: readonly string[]
}

export type Relation =
  | (RelationBase & { kind: Exclude<RelationKind, 'löst ab'> })
  | (RelationBase & {
      kind: 'löst ab'
      /** `teilweise`: nur für einen Teil des Geltungsbereichs oder Zeitraums von B. */
      extent: 'ganz' | 'teilweise'
    })

interface DecisionBase {
  id: string
  revoked: boolean
  /** Relationen, die der Nutzer beim Entscheiden oder bei einer späteren Bestätigung kannte. */
  knownRelationIds: readonly string[]
}

export type Decision = DecisionBase &
  (
    | { kind: 'verworfen'; claimIds: readonly [string, string] }
    | { kind: 'vorrang'; preferredId: string; otherId: string }
  )

export type State =
  | 'noch nicht abgeglichen'
  | 'kein Widerspruch bekannt'
  | 'umstritten'
  | 'zu klären'
  | 'teilweise überholt'
  | 'überholt'

export interface Reason {
  /** Zustand, für den dieser Grund spricht. */
  state: 'umstritten' | 'zu klären' | 'teilweise überholt' | 'überholt'
  counterpartId: string
  relationIds: string[]
  decisionIds: string[]
}

export interface ClaimState {
  state: State
  /** Alle zutreffenden Gründe, auch solche für einen nachrangigen Zustand. */
  reasons: Reason[]
}

/** Was gegen die Entscheidung spricht und dem Nutzer neu ist. Beides leer: Eine ihrer Aussagen gibt es nicht mehr. */
export interface Review {
  relationIds: string[]
  decisionIds: string[]
}

export interface StateInput {
  claims: readonly Claim[]
  activeVersionIds: ReadonlySet<string>
  /** Aussagen, für die Schritt 6 abgeschlossen ist. */
  reconciledClaimIds: ReadonlySet<string>
  relations: readonly Relation[]
  decisions: readonly Decision[]
}

export interface StateResult {
  /** Auch Aussagen abgewählter Fassungen, jeweils gemessen am aktiven Bestand. */
  claims: Map<string, ClaimState>
  /** Nur Entscheidungen mit der Markierung „bitte prüfen“. */
  reviews: Map<string, Review>
}

interface Edge {
  from: string
  to: string
}

interface Supersession extends Edge {
  relationId: string
  partial: boolean
}

interface Pair {
  ids: readonly [string, string]
  relations: Relation[]
  decisions: Decision[]
}

/** Was die Dokumente über ein Paar sagen, ohne Entscheidungen des Nutzers. */
interface Finding {
  kind: 'widerspruch' | 'unklar' | 'ablösung' | 'vereinbar' | 'nichts'
  relationIds: string[]
  /** Belegte Ablösungen, auch wenn eine andere Relation ihnen widerspricht. */
  supersessions: Supersession[]
  /** Belegte Relationen `vereinbar`. */
  compatible: string[]
}

/** Trifft mehreres zu, gewinnt der vordere Zustand. */
const PRECEDENCE = ['überholt', 'umstritten', 'zu klären', 'teilweise überholt'] as const

const sorted = (ids: Iterable<string>): string[] => [...new Set(ids)].sort()

const topicOf = (claim?: Pick<Claim, 'attribute'>) => claim?.attribute?.trim().toLowerCase()

/**
 * Betreffen zwei Aussagen dasselbe Merkmal? Nur dort kann ein Beleg aus einem dritten Dokument
 * einen Streit klären, also auch nur dort sein Wegfall einen neu öffnen. Ohne Merkmal: ja.
 */
export function sameTopic(a?: Pick<Claim, 'attribute'>, b?: Pick<Claim, 'attribute'>): boolean {
  const [x, y] = [topicOf(a), topicOf(b)]
  return x === undefined || y === undefined || x === y
}

const pairKey = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a])

function reaches(from: string, to: string, next: Map<string, string[]>): boolean {
  const seen = new Set([from])
  const open = [from]
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (id === to) return true
    for (const n of next.get(id) ?? []) {
      if (seen.has(n)) continue
      seen.add(n)
      open.push(n)
    }
  }
  return false
}

function successors(edges: Iterable<Edge>): Map<string, string[]> {
  const next = new Map<string, string[]>()
  for (const { from, to } of edges) {
    const targets = next.get(from)
    if (targets) targets.push(to)
    else next.set(from, [to])
  }
  return next
}

/** Kanten, die Teil eines Kreises sind. */
function inCycle<E extends Edge>(edges: readonly E[]): Set<E> {
  const next = successors(edges)
  return new Set(edges.filter(({ from, to }) => reaches(to, from, next)))
}

/**
 * Zustand jeder Aussage nach Abschnitt 5.3 des Plans. Reine Funktion, das Ergebnis hängt nicht von der
 * Reihenfolge der Eingabe ab. Im Zweifel bleibt ein Konflikt offen, statt dass etwas als überholt gilt.
 */
export function computeStates(input: StateInput): StateResult {
  const claims = new Map(input.claims.map((c) => [c.id, c]))
  const isActive = (id: string) => input.activeVersionIds.has(claims.get(id)?.versionId ?? '')
  /** Nur aktive Aussagen, die ihre Passage nicht widerlegt, wirken auf andere. */
  const hasEffect = (id: string) => isActive(id) && claims.get(id)?.supported !== 'nein'
  const holds = (id: string) => claims.get(id)?.modality === 'gilt'
  const isUnchecked = (id: string) => claims.get(id)?.supported === 'ungeprüft'

  const pairs = new Map<string, Pair>()
  function pairOf(a: string, b: string): Pair {
    const key = pairKey(a, b)
    const pair = pairs.get(key) ?? { ids: [a, b], relations: [], decisions: [] }
    pairs.set(key, pair)
    return pair
  }

  for (const relation of input.relations) {
    const { id, a, b } = relation
    if (a === b || !claims.has(a) || !claims.has(b)) {
      throw new Error(`Relation ${id} verbindet nicht zwei bekannte Aussagen`)
    }
    pairOf(a, b).relations.push(relation)
  }

  const reviews = new Map<string, Review>()
  function review(decisionId: string, relationIds: string[], decisionIds: string[] = []) {
    const before = reviews.get(decisionId)
    reviews.set(decisionId, {
      relationIds: sorted([...(before?.relationIds ?? []), ...relationIds]),
      decisionIds: sorted([...(before?.decisionIds ?? []), ...decisionIds]),
    })
  }

  /**
   * Meldet nur, was nach der Entscheidung dazukam. Gleichlautende Entscheidungen zum Paar zählen
   * zusammen: Wer noch einmal dasselbe entscheidet, hakt damit auch die frühere ab.
   */
  function reviewNews(decisions: readonly Decision[], relationIds: readonly string[]) {
    const known = new Set(decisions.flatMap((d) => d.knownRelationIds))
    const news = relationIds.filter((id) => !known.has(id))
    if (news.length > 0) for (const { id } of decisions) review(id, news)
  }

  for (const decision of input.decisions) {
    if (decision.revoked) continue
    const [a, b] =
      decision.kind === 'verworfen' ? decision.claimIds : [decision.preferredId, decision.otherId]
    if (a !== b && claims.has(a) && claims.has(b)) pairOf(a, b).decisions.push(decision)
    else review(decision.id, [])
  }

  function assess(pair: Pair): Finding {
    const contradicting: string[] = []
    const compatible: string[] = []
    const unclear: string[] = []
    const supersessions: Supersession[] = []
    for (const relation of pair.relations) {
      const { id, a, b, kind, evidenceVersionIds } = relation
      const proven =
        evidenceVersionIds.length > 0 &&
        evidenceVersionIds.every((v) => input.activeVersionIds.has(v))
      if (kind === 'unklar') unclear.push(id)
      else if (kind === 'widerspricht') contradicting.push(id)
      else if (kind === 'vereinbar') {
        if (proven) compatible.push(id)
        else if (sameTopic(claims.get(a), claims.get(b))) contradicting.push(id)
      } else if (kind === 'löst ab') {
        if (!proven || isUnchecked(a) || isUnchecked(b)) contradicting.push(id)
        else if (hasEffect(a) && holds(a)) {
          const partial = relation.extent === 'teilweise'
          supersessions.push({ from: a, to: b, relationId: id, partial })
        }
      }
    }
    const superseding = supersessions.map((s) => s.relationId)
    const found = (kind: Finding['kind'], relationIds: string[]): Finding => ({
      kind,
      relationIds,
      supersessions,
      compatible,
    })
    if (superseding.length > 0 && compatible.length > 0) {
      return found('widerspruch', [...superseding, ...compatible])
    }
    if (superseding.length > 0) return found('ablösung', superseding)
    if (compatible.length > 0) return found('vereinbar', compatible)
    if (contradicting.length > 0 && pair.ids.every(holds)) {
      return found('widerspruch', contradicting)
    }
    if (unclear.length > 0) return found('unklar', unclear)
    return found('nichts', [])
  }
  const findings = new Map([...pairs].map(([key, pair]) => [key, assess(pair)]))

  // Entscheidungen, die sich gegenseitig ausschließen, wirken nicht. Das Paar bleibt umstritten.
  const clashing = new Set<string>()
  const dismissed = new Set<string>()
  let priorities: (Edge & { key: string; decisionIds: string[] })[] = []
  for (const [key, { decisions }] of pairs) {
    const [first] = decisions
    if (!first) continue
    const outcomes = decisions.map((d) => (d.kind === 'vorrang' ? d.preferredId : null))
    const decisionIds = sorted(decisions.map((d) => d.id))
    if (new Set(outcomes).size > 1) {
      clashing.add(key)
      for (const id of decisionIds) review(id, [], decisionIds)
    } else if (first.kind === 'verworfen') {
      dismissed.add(key)
    } else {
      priorities.push({ from: first.preferredId, to: first.otherId, key, decisionIds })
    }
  }
  const circular = inCycle(priorities.filter((p) => isActive(p.from)))
  const nextInCircle = successors(circular)
  for (const { key, from, decisionIds } of circular) {
    clashing.add(key)
    const involved = [...circular]
      .filter((o) => reaches(from, o.from, nextInCircle) && reaches(o.from, from, nextInCircle))
      .flatMap((o) => o.decisionIds)
    for (const id of decisionIds) review(id, [], involved)
  }
  priorities = priorities.filter((p) => !circular.has(p))

  const prioritized = new Set(priorities.map((p) => p.key))
  const isUndecided = (key: string) =>
    !dismissed.has(key) && !prioritized.has(key) && !clashing.has(key)
  const activePriorities = priorities.filter((p) => isActive(p.from))

  const documented = [...findings]
    .filter(([key, finding]) => finding.kind === 'ablösung' && isUndecided(key))
    .flatMap(([, finding]) => finding.supersessions)
  const cycle = inCycle<Edge>([...documented, ...activePriorities])
  const acyclic = documented.filter((s) => !cycle.has(s))

  // Zwei Klarstellungen zu den beiden Seiten eines Konflikts, die sich selbst widersprechen,
  // lösen ihn nicht auf, solange die jeweils andere nicht überholt ist.
  const isConflict = (a: string, b: string) => {
    const key = pairKey(a, b)
    return isUndecided(key) && findings.get(key)?.kind === 'widerspruch'
  }
  const isOpposed = (a: string, b: string) => {
    const key = pairKey(a, b)
    return clashing.has(key) || (!dismissed.has(key) && findings.get(key)?.kind === 'widerspruch')
  }
  const opponents = new Map(
    acyclic.map((s) => [
      s,
      acyclic.filter((o) => isConflict(s.to, o.to) && isOpposed(s.from, o.from)),
    ]),
  )
  const superseded = new Set(activePriorities.map((p) => p.to))
  const acting = new Set<Supersession>()
  // Jede Runde kann nur weitere Ablösungen freigeben, deshalb ist das Ergebnis eindeutig.
  for (let before = -1; before !== acting.size; ) {
    before = acting.size
    for (const [s, against] of opponents) {
      if (!against.every((o) => superseded.has(o.from))) continue
      acting.add(s)
      if (!s.partial) superseded.add(s.to)
    }
  }

  const reasons = new Map<string, Map<string, Reason>>(input.claims.map((c) => [c.id, new Map()]))
  function addReason(
    claimId: string,
    state: Reason['state'],
    counterpartId: string,
    relationIds: string[],
    decisionIds: string[] = [],
  ) {
    const own = reasons.get(claimId)
    const key = JSON.stringify([PRECEDENCE.indexOf(state), counterpartId])
    const before = own?.get(key)
    own?.set(key, {
      state,
      counterpartId,
      relationIds: sorted([...(before?.relationIds ?? []), ...relationIds]),
      decisionIds: sorted([...(before?.decisionIds ?? []), ...decisionIds]),
    })
  }
  function addMutual(
    [a, b]: readonly [string, string],
    state: 'umstritten' | 'zu klären',
    relationIds: string[],
    decisionIds: string[] = [],
  ) {
    if (hasEffect(b)) addReason(a, state, b, relationIds, decisionIds)
    if (hasEffect(a)) addReason(b, state, a, relationIds, decisionIds)
  }

  for (const { from, to, decisionIds } of activePriorities) {
    addReason(to, 'überholt', from, [], decisionIds)
  }
  for (const s of documented) {
    if (acting.has(s)) {
      addReason(s.to, s.partial ? 'teilweise überholt' : 'überholt', s.from, [s.relationId])
      continue
    }
    // Blockiert: bleibt auch dann offen, wenn die ablösende Aussage selbst überholt ist.
    addMutual([s.from, s.to], 'umstritten', [s.relationId])
    for (const o of opponents.get(s) ?? []) {
      if (!acting.has(o)) addMutual([s.to, o.to], 'umstritten', [s.relationId, o.relationId])
    }
  }
  for (const [key, { ids, relations, decisions }] of pairs) {
    const finding = findings.get(key)
    if (clashing.has(key)) {
      addMutual(
        ids,
        'umstritten',
        relations.filter((r) => r.kind !== 'gleich' && r.kind !== 'ohne Bezug').map((r) => r.id),
        decisions.map((d) => d.id),
      )
    } else if (finding && isUndecided(key)) {
      if (finding.kind === 'unklar') addMutual(ids, 'zu klären', finding.relationIds)
      if (finding.kind === 'widerspruch') {
        const [a, b] = ids
        if (hasEffect(b) && !superseded.has(b)) addReason(a, 'umstritten', b, finding.relationIds)
        if (hasEffect(a) && !superseded.has(a)) addReason(b, 'umstritten', a, finding.relationIds)
      }
    }
  }

  for (const key of dismissed) {
    const pair = pairs.get(key)
    const against = findings.get(key)?.supersessions ?? []
    if (!pair?.ids.every(hasEffect) || against.length === 0) continue
    reviewNews(
      pair.decisions,
      against.map((s) => s.relationId),
    )
  }
  for (const { key, from, to } of activePriorities) {
    const finding = findings.get(key)
    const against = (finding?.supersessions ?? [])
      .filter((s) => s.to === from)
      .map((s) => s.relationId)
    if (finding && hasEffect(to)) against.push(...finding.compatible)
    for (const reason of reasons.get(from)?.values() ?? []) {
      if (reason.state !== 'zu klären') against.push(...reason.relationIds)
    }
    reviewNews(pairs.get(key)?.decisions ?? [], against)
  }

  const states = new Map<string, ClaimState>()
  for (const [id, own] of reasons) {
    const list = [...own].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, reason]) => reason)
    const fallback = input.reconciledClaimIds.has(id)
      ? 'kein Widerspruch bekannt'
      : 'noch nicht abgeglichen'
    const state = PRECEDENCE.find((s) => list.some((r) => r.state === s)) ?? fallback
    states.set(id, { state, reasons: list })
  }
  return { claims: states, reviews }
}
