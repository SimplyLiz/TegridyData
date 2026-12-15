/** Dateiformat des Paarvergleichs: JSONL, erste Zeile Metadaten, dann je Aussage eine Zeile. */
import { readFileSync } from 'node:fs'
import * as z from 'zod'
import type { RelateClaim, RelateDocument } from '../../src/claims/candidates.ts'
import { hashOf } from '../variants/format.ts'
import { type InputDocument, type Log, passageKey } from './format.ts'

const meta = z.object({
  type: z.literal('meta'),
  model: z.string(),
  embedder: z.string(),
  /** Stand von Prompts, Schemas und Grenzen, `RELATE_VERSION`. */
  relateVersion: z.string(),
  /** Dokumente, Zerlegung und Aussagen. */
  inputHash: z.string(),
  /** Ergebnisdatei von `versuch:aussagen`. */
  claims: z.string(),
  gitSha: z.string(),
  startedAt: z.string(),
})
export type RelateMeta = z.infer<typeof meta>

const resumed = z.object({
  type: z.literal('fortsetzung'),
  gitSha: z.string(),
  startedAt: z.string(),
})

const relation = z.object({
  a: z.string(),
  b: z.string(),
  question: z.string().nullable(),
  evidence: z.array(z.object({ documentTextId: z.string(), start: z.number(), end: z.number() })),
})
const relationRow = z.union([
  relation.extend({ kind: z.literal('löst ab'), extent: z.enum(['ganz', 'teilweise']) }),
  relation.extend({
    kind: z.enum(['gleich', 'vereinbar', 'widerspricht', 'unklar', 'ohne Bezug']),
  }),
])

const row = z.object({
  type: z.literal('abgleich'),
  claimId: z.string(),
  relations: z.array(relationRow),
  supported: z.array(
    z.object({ claimId: z.string(), supported: z.enum(['ja', 'nein', 'ungeprüft']) }),
  ),
  /** Nicht null heißt gescheitert, `--weiter` wiederholt die Zeile. */
  error: z.string().nullable(),
  usage: z.object({
    calls: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cacheReadTokens: z.number(),
    cacheWriteTokens: z.number(),
  }),
  ms: z.number(),
})
export type RelateRow = z.infer<typeof row>

const line = z.union([meta, resumed, row])

export interface RelateLog {
  meta: RelateMeta
  /** Je Aussage die neueste Zeile. */
  rows: Map<string, RelateRow>
}

/** Eine letzte Zeile ohne Zeilenende zählt nicht, jede andere kaputte Zeile ist ein Fehler. */
export function readRelateLog(path: string): RelateLog {
  const [first, ...rest] = readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((text, i) => {
      try {
        return line.parse(JSON.parse(text))
      } catch (cause) {
        throw new Error(`${path}, Zeile ${i + 1}: ungültig`, { cause })
      }
    })
  if (first?.type !== 'meta') throw new Error(`${path}: erste Zeile ohne Metadaten`)
  const rows = rest.filter((r) => r.type === 'abgleich')
  return { meta: first, rows: new Map(rows.map((r) => [r.claimId, r])) }
}

export interface RelateInput {
  documents: Map<string, RelateDocument>
  /** In der Reihenfolge der Dokumente, so wie sie nacheinander importiert würden. */
  claims: RelateClaim[]
}

/** Der Pfad ist die ID des Dokuments, Passage und Nummer sind die ID der Aussage. */
export function relateInput(documents: readonly InputDocument[], log: Log): RelateInput {
  const claims: RelateClaim[] = []
  let missing = 0
  for (const { path, passages } of documents) {
    for (const passage of passages) {
      const key = passageKey(path, passage)
      const found = log.rows.get(key)
      if (found?.type !== 'passage' || found.error !== null) {
        missing++
        continue
      }
      found.claims.forEach((claim, i) => {
        claims.push({
          ...claim,
          id: `${key}#${i + 1}`,
          documentTextId: path,
          passageStart: passage.start,
        })
      })
    }
  }
  if (missing > 0) {
    throw new Error(`${missing} Passagen nicht erschlossen: erst versuch:aussagen fortsetzen`)
  }
  return { documents: new Map(documents.map((d) => [d.path, d])), claims }
}

export function relateInputHash({ documents, claims }: RelateInput): string {
  return hashOf([[...documents], claims])
}
