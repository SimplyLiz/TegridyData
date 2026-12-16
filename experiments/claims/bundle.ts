/**
 * Versuch: mehrere Aussagen einer Passage in einem Aufruf einordnen, neben dem heutigen Einordnen aus
 * `src/claims/relate.ts`. Plan: docs/plans/2026-12-16-bundled-classification.md
 */
import * as z from 'zod'
import type { RelateClaim, RelateDocuments } from '../../src/claims/candidates.ts'
import { blocks } from '../../src/claims/extract.ts'
import {
  CLASSIFY_PROMPT,
  COMMON_RULES,
  CONTEXT_CHARS,
  claimLine,
  classifyInput,
  classifySchema,
  isUnrelated,
  locateEvidence,
  type Place,
  placeBlock,
  placeOf,
  withoutRelation,
} from '../../src/claims/relate.ts'
import type { StructuredRequest } from '../../src/model/structured.ts'
import { type ClassifyTask, pairId } from './bundle-data.ts'

/** Wie `CLASSIFY_PROMPT`, nur für mehrere Aussagen. Die Einordnungen sind wörtlich dieselben. */
export const BUNDLE_PROMPT = `Du vergleichst mehrere Aussagen aus derselben Passage mit Kandidaten, also Aussagen aus demselben oder anderen Dokumenten. Die Kandidaten hat eine grobe Suche ausgewählt, viele haben nichts mit der Aussage zu tun. Zu jeder Aussage steht, welche Kandidaten für sie zu beurteilen sind. Derselbe Kandidat kann bei mehreren Aussagen stehen und bei jeder anders einzuordnen sein. Beurteile jede Aussage für sich und jeden Kandidaten unabhängig von den anderen. Vergleiche die Aussagen nicht miteinander.

Jede Aussage hat ihr eigenes Ergebnis: statement1 gehört zu Aussage 1, statement2 zu Aussage 2 und so weiter. Darin stehen unrelated und results nur für die Kandidaten dieser Aussage.

${between(CLASSIFY_PROMPT, 'Ohne Bezug ist ein Kandidat', 'Jede Nummer steht genau einmal')}Bei jeder Aussage steht jede Nummer ihrer Kandidaten genau einmal in einer ihrer beiden Listen, auch wenn dieselbe Nummer schon bei einer anderen Aussage vorkam.

question: bei „unklar“ und „vereinbar“ die kurze Frage, die zu klären wäre, sonst null.

${COMMON_RULES}`

function between(text: string, from: string, to: string): string {
  const [start, end] = [text.indexOf(from), text.indexOf(to)]
  if (start < 0 || end < start) throw new Error(`Im Prompt fehlt „${from}“ oder „${to}“`)
  return text.slice(start, end)
}

/** Jeder Kandidat und jede Passage einmal. Die Nummern gelten für das ganze Bündel. */
export function bundleInput(
  documents: RelateDocuments,
  tasks: readonly ClassifyTask[],
): { user: string; places: Place[]; candidates: RelateClaim[]; numbers: number[][] } {
  const [first] = tasks
  if (!first) throw new Error('Leeres Bündel')
  if (tasks.some((t) => t.run !== first.run || t.claim.passageStart !== first.claim.passageStart)) {
    throw new Error('Ein Bündel umfasst nur eine Passage')
  }
  const candidates = [
    ...new Map(tasks.flatMap((t) => t.candidates).map((c) => [c.id, c] as const)).values(),
  ]
  const numberOf = new Map(candidates.map((c, i) => [c.id, i + 1]))
  const numbers = tasks.map((t) =>
    t.candidates.map((c) => numberOf.get(c.id) ?? 0).sort((a, b) => a - b),
  )
  const places = [placeOf(documents, first.claim, CONTEXT_CHARS)]
  const placeNumbers = new Map<string, number>()
  const lines = candidates.map((candidate, i) => {
    const key = `${candidate.passageStart}:${candidate.documentTextId}`
    const number = placeNumbers.get(key) ?? places.push(placeOf(documents, candidate))
    placeNumbers.set(key, number)
    return `Kandidat ${i + 1}: ${claimLine(documents, candidate, number)}`
  })
  const statements = tasks.map(
    ({ claim }, i) =>
      `Aussage ${i + 1}: ${claimLine(documents, claim, 1)}\n` +
      `Zu beurteilen für Aussage ${i + 1}: Kandidat ${numbers[i]?.join(', ')}`,
  )
  const user = blocks([
    ['Aussagen', statements.join('\n')],
    ['Kandidaten', lines.join('\n')],
    ...places.map((place, i) => placeBlock(documents, place, i + 1)),
  ])
  return { user, places, candidates, numbers }
}

/** Die Antwort zu einer einzelnen Aussage, mit den Feldern von heute. */
export type Reply = z.infer<ReturnType<typeof classifySchema>>

/**
 * `numbers`: je Aussage die Nummern ihrer Kandidaten. Jede muss bei ihrer Aussage genau einmal
 * vorkommen. Ein eigenes Feld je Aussage, damit schon das JSON-Schema keine Aussage auslassen lässt.
 */
export function bundleSchema(numbers: readonly (readonly number[])[]) {
  const entry = z.object(classifySchema(1).shape).meta({ additionalProperties: false })
  const fields = Object.fromEntries(
    numbers.map((own, i) => [
      `statement${i + 1}`,
      entry.superRefine((reply, context) => {
        const related = reply.results.filter((r) => !isUnrelated(r.kind))
        const given = [...withoutRelation(reply), ...related.map((r) => r.candidate)]
        const report = (found: number[], problem: string) => {
          if (found.length === 0) return
          const message = `Aussage ${i + 1}: ${problem}: ${found.join(', ')}`
          context.addIssue({ code: 'custom', message })
        }
        report(
          own.filter((n) => !given.includes(n)),
          'Diese Kandidaten fehlen in unrelated und in results',
        )
        report(
          own.filter((n) => given.filter((m) => m === n).length > 1),
          'Diese Kandidaten sind mehrfach eingeordnet, jeder darf nur einmal vorkommen',
        )
        report(
          [...new Set(given)].filter((n) => !own.includes(n)),
          `Diese Kandidaten gehören nicht zu dieser Aussage, es sind nur ${own.join(', ')}`,
        )
      }),
    ]),
  )
  return z.object(fields).meta({ additionalProperties: false })
}

/** Ergebnis eines Paars vor der Gegenprüfung. */
export interface Classified {
  pair: string
  kind: Reply['results'][number]['kind']
  /** Ginge in der App weiter zur Gegenprüfung. false: Danach prüft das Paar niemand mehr. */
  checked: boolean
}

export interface ClassifyCall {
  request: StructuredRequest<Reply[]>
  pairs: number
  read: (replies: readonly Reply[]) => Classified[]
}

/** Dieselben Regeln wie in `reconcileClaim`, bis zur Gegenprüfung. */
function readReply(
  documents: RelateDocuments,
  claim: RelateClaim,
  candidateOf: (number: number) => RelateClaim | undefined,
  places: readonly Place[],
  reply: Reply,
): Classified[] {
  const find = (number: number) => {
    const candidate = candidateOf(number)
    if (!candidate) throw new Error(`Kandidat ${number} fehlt`)
    return candidate
  }
  const holds = (c: RelateClaim) => c.modality === 'gilt'
  const unrelated = [...withoutRelation(reply)].map((number) => ({
    pair: pairId(claim, find(number)),
    kind: 'ohne Bezug' as const,
    checked: false,
  }))
  const related = reply.results.flatMap(({ candidate: number, kind, evidence }) => {
    if (isUnrelated(kind)) return []
    const candidate = find(number)
    const isProven =
      kind === 'vereinbar' &&
      locateEvidence(documents, places, evidence).some(
        ({ documentTextId: id }) => id === claim.documentTextId || id === candidate.documentTextId,
      )
    const applies =
      kind === 'löst Kandidat ab'
        ? holds(claim)
        : kind === 'wird von Kandidat abgelöst'
          ? holds(candidate)
          : holds(claim) && holds(candidate)
    const checked = kind !== 'gleich' && !isProven && applies
    return [{ pair: pairId(claim, candidate), kind, checked }]
  })
  return [...unrelated, ...related]
}

/** Der Aufruf von heute, mit Prompt, Eingabe und Schema der App. */
export function singleCall(documents: RelateDocuments, task: ClassifyTask): ClassifyCall {
  const { claim, candidates } = task
  const { user, places } = classifyInput(documents, claim, candidates)
  const schema = classifySchema(candidates.length)
  return {
    request: { purpose: 'abgleichen', system: CLASSIFY_PROMPT, user, schema: asList(schema) },
    pairs: candidates.length,
    read: ([reply]) =>
      reply ? readReply(documents, claim, (n) => candidates[n - 1], places, reply) : [],
  }
}

const asList = (schema: z.ZodType<Reply>): z.ZodType<Reply[]> => schema.transform((r) => [r])

export function bundleCall(
  documents: RelateDocuments,
  tasks: readonly ClassifyTask[],
): ClassifyCall {
  const { user, places, candidates, numbers } = bundleInput(documents, tasks)
  const schema = bundleSchema(numbers).transform((reply) =>
    tasks.map((_, i) => reply[`statement${i + 1}`] as Reply),
  )
  return {
    request: { purpose: 'abgleichen', system: BUNDLE_PROMPT, user, schema },
    pairs: numbers.reduce((sum, own) => sum + own.length, 0),
    read: (replies) =>
      tasks.flatMap(({ claim }, i) => {
        const reply = replies[i]
        if (!reply) throw new Error(`Aussage ${i + 1} fehlt`)
        return readReply(documents, claim, (n) => candidates[n - 1], places, reply)
      }),
  }
}
