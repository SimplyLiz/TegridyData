/** Dateiformate der Messung: Antworten und Urteile als JSONL, erste Zeile Metadaten. */
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, truncateSync } from 'node:fs'
import * as z from 'zod'
import type { Split } from '../../evals/load.ts'
import { CATEGORIES, type EvalCase } from '../../evals/schema.ts'

const options = z.object({
  variants: z.array(z.string()).min(1),
  runs: z.number().int().positive(),
  caseIds: z.array(z.string()).min(1),
})
export type RunOptions = z.infer<typeof options>

const answerMeta = z.object({
  type: z.literal('meta'),
  model: z.string(),
  embedder: z.string(),
  promptHash: z.string(),
  /** Dokumente, Titel, Fragen und Abwahl: alles, wovon die Antworten abhängen. */
  inputHash: z.string(),
  topK: z.number(),
  /** Fehlt in Dateien aus der Zeit, als es nur Entwicklungsfälle gab. */
  split: z.enum(['dev', 'holdout']).optional(),
  /** Nur mit C oder D: Prompts des Erschließens und Abgleichens und Form der Konflikthinweise. */
  knowledgeHash: z.string().optional(),
  gitSha: z.string(),
  startedAt: z.string(),
  options,
})
export type AnswerMeta = z.infer<typeof answerMeta>

/** Jedes `--weiter` hinterlässt eine Zeile. Es gelten die zuletzt genannten Optionen. */
const resumed = z.object({
  type: z.literal('fortsetzung'),
  gitSha: z.string(),
  startedAt: z.string(),
  options,
})

const citation = z.object({
  /** Stelle im Dokument, null bei ungültigen Zitaten. */
  document: z.string().nullable(),
  start: z.number().nullable(),
  end: z.number().nullable(),
  quoted: z.string(),
  valid: z.boolean(),
})
const segment = z.object({ text: z.string(), citations: z.array(citation) })
export type Segment = z.infer<typeof segment>

const conflictSide = z.object({
  passages: z.array(z.number()),
  quoted: z.string(),
  state: z.string(),
})
const conflictNote = z.object({
  status: z.enum(['offen', 'aufgelöst', 'entschieden']),
  sides: z.tuple([conflictSide, conflictSide]),
  hasPriority: z.boolean(),
  evidence: z.array(z.number()),
})

const answerRow = z.object({
  type: z.literal('antwort'),
  caseId: z.string(),
  category: z.enum(CATEGORIES),
  variant: z.string(),
  run: z.number().int().positive(),
  segments: z.array(segment),
  passages: z.array(z.object({ document: z.string(), start: z.number(), end: z.number() })),
  /** Nur C und D: So viele der letzten `passages` kamen über bekannte Konflikte dazu. */
  added: z.number().optional(),
  /** Nur D: was dem Modell über bekannte Konflikte gesagt wurde. Nummern zählen in `passages`. */
  notes: z.array(conflictNote).optional(),
  searchStatus: z.enum(['ok', 'teilweise', 'leer', 'fehler']).nullable(),
  stop: z.enum(['fertig', 'abgelehnt', 'abgeschnitten']).nullable(),
  /** Nicht null heißt gescheitert: keine verwertbare Antwort, `--weiter` wiederholt sie. */
  error: z.string().nullable(),
  searchMs: z.number().nullable(),
  /** Beide ab der Frage, also mit Suche. */
  firstTextMs: z.number().nullable(),
  totalMs: z.number(),
  /** null, wenn der Anbieter keine Zahl nennt. Geschätzt wird nie. */
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  /** Hash des gesendeten Textes. Gleich heißt: dieselbe Anfrage, nicht unbedingt dieselbe Antwort. */
  requestHash: z.string().optional(),
})
export type AnswerRow = z.infer<typeof answerRow>

const unjudged = z.object({
  ok: z.literal(false),
  reason: z.string(),
  /** Die Anfrage selbst scheiterte, nicht die Form der Antwort: beim Fortsetzen wiederholen. */
  retry: z.boolean(),
})
const verdict = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion('ok', [z.object({ ok: z.literal(true), value }), unjudged])
export type Verdict<T> = { ok: true; value: T } | z.infer<typeof unjudged>

export const STATUSES = ['beantwortet', 'widerspruch', 'zu-klären', 'keine-antwort'] as const
export type Status = (typeof STATUSES)[number]
export const LIMITS = ['ja', 'nein', 'nicht zutreffend'] as const
export const SUPPORT = ['ja', 'teilweise', 'nein'] as const
export type Support = (typeof SUPPORT)[number]

/** Zählt hoch, wenn alte Urteilsdateien nicht mehr lesbar sind. Die ersten hatten keine Nummer. */
export const JUDGE_FORMAT = 2

const judgeMeta = z.object({
  type: z.literal('meta'),
  format: z.literal(JUDGE_FORMAT),
  judge: z.string(),
  promptHash: z.string(),
  answers: z.string(),
  startedAt: z.string(),
  /** Nur ab der dritten Fassung des Richters. */
  gitSha: z.string().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
})
export type JudgeMeta = z.infer<typeof judgeMeta>

const judgeRow = z.object({
  type: z.literal('urteil'),
  caseId: z.string(),
  variant: z.string(),
  run: z.number().int().positive(),
  /** Hash dessen, was der Richter sah. Passt er nicht mehr, gilt das Urteil nicht. */
  inputHash: z.string(),
  status: verdict(z.enum(STATUSES)),
  /** Wesentliche Angaben der Sollantwort, die fehlen. */
  missing: verdict(z.array(z.string())),
  /** Falsche Behauptungen, auch erfundene Widersprüche und falsche Rechnungen. */
  wrong: verdict(z.array(z.string())),
  limits: verdict(z.object({ respected: z.enum(LIMITS), reason: z.string() })),
  conclusion: verdict(z.object({ allowed: z.boolean(), reason: z.string() })),
  /** Alle Segmente mit Zitaten, `segment` ist der Index in der Antwort. */
  support: verdict(z.array(z.object({ segment: z.number(), supported: z.enum(SUPPORT) }))),
  /** Einzelbefunde der dritten Fassung, aus denen der Code die Teilurteile oben ableitet. */
  detail: z.unknown().optional(),
})
export type JudgeRow = z.infer<typeof judgeRow>

/** Die Teilurteile des Richters, jedes eine eigene Anfrage. */
export const CRITERIA = [
  'status',
  'missing',
  'wrong',
  'limits',
  'conclusion',
  'support',
] as const satisfies (keyof JudgeRow)[]
export type Criterion = (typeof CRITERIA)[number]

/**
 * „Richtig“ urteilt nicht das Modell, es folgt aus den Teilurteilen. Null heißt nicht bewertbar: Ein
 * Teilurteil fehlt, und kein anderes schließt „richtig“ schon aus. Die Stützung zählt nicht mit.
 */
export function isCorrect(row: JudgeRow, expected: Status): boolean | null {
  const { status, missing, wrong, limits, conclusion } = row
  const parts = [
    status.ok ? status.value === expected : null,
    missing.ok ? missing.value.length === 0 : null,
    wrong.ok ? wrong.value.length === 0 : null,
    limits.ok ? limits.value.respected !== 'nein' : null,
    conclusion.ok ? conclusion.value.allowed : null,
  ]
  if (parts.includes(false)) return false
  return parts.includes(null) ? null : true
}

export function rowKey(row: { caseId: string; variant: string; run: number }): string {
  return `${row.caseId}/${row.variant}/${row.run}`
}

export function answerText(row: AnswerRow): string {
  return row.segments.map((s) => s.text).join('')
}

export function hashOf(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

export function allCases(split: Split): EvalCase[] {
  return split.families.flatMap((f) => f.cases)
}

export function documentTitles(split: Split): Map<string, string> {
  return new Map(split.families.flatMap((f) => f.documents).map((d) => [d.path, d.title]))
}

/** Sollantworten fehlen mit Absicht: Sie zu korrigieren macht die Antworten nicht ungültig. */
export function inputHash(split: Split): string {
  return hashOf([
    [...split.documents].sort(([a], [b]) => (a < b ? -1 : 1)),
    [...documentTitles(split)].sort(([a], [b]) => (a < b ? -1 : 1)),
    allCases(split).map((c) => [c.id, c.question, c.deselected]),
  ])
}

export function checkInput(meta: AnswerMeta, split: Split): void {
  if (meta.inputHash !== inputHash(split)) {
    throw new Error('Dokumente oder Fragen haben sich seit dem Lauf geändert')
  }
}

/** Mit allen Ursachen: „fetch failed“ allein sagt nicht, was los war. */
export function describeError(error: unknown): string {
  const parts: string[] = []
  for (let e = error; e !== undefined && e !== null && parts.length < 5; ) {
    if (!(e instanceof Error)) {
      parts.push(String(e))
      break
    }
    const code = 'code' in e ? String(e.code) : ''
    parts.push(
      [e.message || e.name, e.message.includes(code) ? '' : code].filter(Boolean).join(' '),
    )
    e = e.cause
  }
  return parts.join(' ← ') || 'unbekannter Fehler'
}

/** Synchron, damit nach jeder Antwort alles auf der Platte steht. */
export function appendLine(path: string, value: unknown): void {
  appendFileSync(path, `${JSON.stringify(value)}\n`)
}

/** Nach einem Absturz mitten im Schreiben: entfernt die angefangene letzte Zeile. */
export function cutUnfinishedLine(path: string): void {
  const content = readFileSync(path)
  const end = content.lastIndexOf('\n') + 1
  if (end < content.length) truncateSync(path, end)
}

/** Eine letzte Zeile ohne Zeilenende zählt nicht, jede andere kaputte Zeile ist ein Fehler. */
function readLines<T>(path: string, schema: z.ZodType<T>): T[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((line, i) => {
      try {
        return schema.parse(JSON.parse(line))
      } catch (cause) {
        throw new Error(`${path}, Zeile ${i + 1}: ungültig`, { cause })
      }
    })
}

export interface AnswerLog {
  meta: AnswerMeta
  options: RunOptions
  /** Je Fall, Variante und Lauf die neueste Zeile. */
  rows: AnswerRow[]
}

export function readAnswers(path: string): AnswerLog {
  const [meta, ...rest] = readLines(path, z.union([answerMeta, resumed, answerRow]))
  if (meta?.type !== 'meta') throw new Error(`${path}: erste Zeile ohne Metadaten`)
  const rows = new Map<string, AnswerRow>()
  let current = meta.options
  for (const line of rest) {
    if (line.type === 'antwort') rows.set(rowKey(line), line)
    else current = line.options
  }
  return { meta, options: current, rows: [...rows.values()] }
}

export interface JudgeLog {
  meta: JudgeMeta
  rows: JudgeRow[]
}

/** Urteilsdatei mit älterem Format. Andere kaputte Dateien meldet erst `readJudgements`. */
export function isOldJudgeFile(path: string): boolean {
  const [first = ''] = readFileSync(path, 'utf8').split('\n', 1)
  try {
    const meta = z
      .object({ type: z.literal('meta'), format: z.unknown().optional() })
      .parse(JSON.parse(first))
    return meta.format !== JUDGE_FORMAT
  } catch {
    return false
  }
}

export function readJudgements(path: string): JudgeLog {
  if (isOldJudgeFile(path)) {
    throw new Error(
      `${path} stammt von einer älteren Fassung des Richters und ist nicht mehr auswertbar. Antworten neu bewerten: pnpm versuch:varianten:bewerten <Antwortdatei>`,
    )
  }
  const [meta, ...rest] = readLines(path, z.union([judgeMeta, judgeRow]))
  if (meta?.type !== 'meta') throw new Error(`${path}: erste Zeile ohne Metadaten`)
  const rows = new Map<string, JudgeRow>()
  for (const line of rest) if (line.type === 'urteil') rows.set(rowKey(line), line)
  return { meta, rows: [...rows.values()] }
}
