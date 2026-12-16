/** Kurzschreibweise für Bestände in den Tests von Konfliktliste und Wissens-Diff. */
import type { Claim, Decision, Relation, RelationKind, StateInput } from './state.ts'

/** Aussage „A“ steht in Fassung „vA“, „A1“ und „A2“ stehen gemeinsam in „vA“. */
export const testClaim = (id: string, over: Partial<Claim> = {}): Claim => ({
  id,
  versionId: `v${id.replace(/\d+$/, '')}`,
  modality: 'gilt',
  supported: 'ja',
  ...over,
})

/** `testRelation('B löst ab A', 'vC')`, Kennung ist der Text. Belegstelle sonst in der Fassung von B. */
export function testRelation(text: string, ...evidence: string[]): Relation {
  const [, a = '', kind = '', b = ''] = /^(\S+) (.+) (\S+)$/.exec(text) ?? []
  const evidenceVersionIds = evidence.length > 0 ? evidence : [testClaim(a).versionId]
  const base = { id: text, a, b, evidenceVersionIds }
  if (kind === 'löst ab') return { ...base, kind, extent: 'ganz' }
  if (kind === 'löst teilweise ab') return { ...base, kind: 'löst ab', extent: 'teilweise' }
  return { ...base, kind: kind as Exclude<RelationKind, 'löst ab'> }
}

/** `off`: abgewählte Fassungen. */
export function testStock(
  claims: readonly (string | Claim)[],
  relations: readonly Relation[],
  { off = [], decisions = [] }: { off?: string[]; decisions?: Decision[] } = {},
): StateInput {
  const list = claims.map((c) => (typeof c === 'string' ? testClaim(c) : c))
  const versions = [
    ...list.map((c) => c.versionId),
    ...relations.flatMap((r) => r.evidenceVersionIds),
  ]
  return {
    claims: list,
    relations,
    decisions,
    activeVersionIds: new Set(versions.filter((v) => !off.includes(v))),
    reconciledClaimIds: new Set(list.map((c) => c.id)),
  }
}
