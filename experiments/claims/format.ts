/** Dateiformat des Versuchs: JSONL, erste Zeile Metadaten, dann je Dokument und Passage eine Zeile. */
import { readFileSync } from 'node:fs'
import * as z from 'zod'
import type { Split } from '../../evals/load.ts'
import { type Passage, splitPassages } from '../../src/passages/split.ts'
import { hashOf } from '../variants/format.ts'

const meta = z.object({
  type: z.literal('meta'),
  model: z.string(),
  /** Stand von Prompts und Schemas, `EXTRACT_VERSION`. */
  extractVersion: z.string(),
  /** Dokumente, Titel, Daten und Passagen: alles, wovon die Aussagen abhängen. */
  inputHash: z.string(),
  gitSha: z.string(),
  startedAt: z.string(),
})
export type Meta = z.infer<typeof meta>

/** Jedes `--weiter` hinterlässt eine Zeile. */
const resumed = z.object({
  type: z.literal('fortsetzung'),
  gitSha: z.string(),
  startedAt: z.string(),
})

const discarded = z.array(
  z.object({ quote: z.string(), reason: z.enum(['nicht gefunden', 'mehrfach']) }),
)
const common = {
  document: z.string(),
  discarded,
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
}

const conditionsRow = z.object({
  type: z.literal('bedingungen'),
  ...common,
  conditions: z.array(
    z.object({
      kind: z.enum(['geltungsbereich', 'zeitraum', 'bezugsgröße']),
      quote: z.string(),
      start: z.number(),
      end: z.number(),
    }),
  ),
})
export type ConditionsRow = z.infer<typeof conditionsRow>

const passageRow = z.object({
  type: z.literal('passage'),
  ...common,
  start: z.number(),
  end: z.number(),
  claims: z.array(
    z.object({
      subject: z.string(),
      attribute: z.string(),
      value: z.string(),
      unit: z.string().nullable(),
      basis: z.string().nullable(),
      negated: z.boolean(),
      modality: z.enum(['gilt', 'vorgeschlagen', 'abgelehnt', 'hypothetisch']),
      scope: z.string().nullable(),
      period: z.string().nullable(),
      start: z.number(),
      end: z.number(),
      supported: z.enum(['ja', 'nein', 'ungeprüft']),
    }),
  ),
})
export type PassageRow = z.infer<typeof passageRow>
export type Row = ConditionsRow | PassageRow

const line = z.union([meta, resumed, conditionsRow, passageRow])

export function rowKey(row: Row): string {
  return row.type === 'bedingungen' ? row.document : passageKey(row.document, row)
}

export function passageKey(document: string, { start, end }: { start: number; end: number }) {
  return `${document}:${start}-${end}`
}

export interface InputDocument {
  path: string
  title: string
  date: string | null
  text: string
  passages: Passage[]
}

/** Alle Dokumente des Teils in fester Reihenfolge, zerlegt wie beim Import. */
export function inputDocuments(split: Split): InputDocument[] {
  return split.families
    .flatMap((f) => f.documents)
    .map(({ path, title, date }) => {
      const text = split.documents.get(path)
      if (text === undefined) throw new Error(`${path}: Datei fehlt`)
      const passages = splitPassages(text, path.endsWith('.md') ? 'md' : 'txt')
      return { path, title, date, text, passages }
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1))
}

export function inputHash(documents: InputDocument[]): string {
  return hashOf(documents)
}

export interface Log {
  meta: Meta
  /** Je Dokument und Passage die neueste Zeile. */
  rows: Map<string, Row>
  /** Alle Zeilen: Auch gescheiterte Versuche haben Tokens und Zeit gekostet. */
  attempts: Row[]
}

/** Eine letzte Zeile ohne Zeilenende zählt nicht, jede andere kaputte Zeile ist ein Fehler. */
export function readLog(path: string): Log {
  const lines = readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((text, i) => {
      try {
        return line.parse(JSON.parse(text))
      } catch (cause) {
        throw new Error(`${path}, Zeile ${i + 1}: ungültig`, { cause })
      }
    })
  const [first, ...rest] = lines
  if (first?.type !== 'meta') throw new Error(`${path}: erste Zeile ohne Metadaten`)
  const attempts = rest.filter((r) => r.type === 'bedingungen' || r.type === 'passage')
  return { meta: first, rows: new Map(attempts.map((r) => [rowKey(r), r])), attempts }
}
