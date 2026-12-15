/** Reine Auswertung: Antworten und Urteile hinein, Tabellen mit absoluten Zahlen heraus. */
import type { Split } from '../../evals/load.ts'
import { CATEGORIES, type EvalCase } from '../../evals/schema.ts'
import {
  type AnswerLog,
  type AnswerRow,
  allCases,
  answerText,
  type Criterion,
  documentTitles,
  hashOf,
  isCorrect,
  type JudgeLog,
  type JudgeRow,
  rowKey,
  type Status,
  type Support,
} from './format.ts'
import { judgeInput } from './judge.ts'

interface Scored {
  row: AnswerRow
  c: EvalCase
  failed: boolean
  /** null: noch kein Urteil oder eines zu einer älteren Fassung von Antwort oder Fall. */
  judgement: JudgeRow | null
  evidence: { inContext: boolean; cited: boolean }[]
  facts: boolean
  forbidden: boolean
}

/**
 * `hit` von `total`. Gescheiterte Antworten stehen in `total` und nie in `hit`. Nicht bewertbare und
 * noch nicht bewertete stehen nicht in `total`, sie gelten weder als richtig noch als falsch.
 */
export interface Count {
  hit: number
  total: number
  failed: number
  unjudgeable: number
  missing: number
}

type Result = boolean | 'nicht bewertbar' | 'ohne Urteil'
/** Nicht Zutreffendes steht weder in `hit` noch in `total`. */
type CriterionResult = Result | 'nicht zutreffend'

interface Metric {
  label: string
  judged: boolean
  measure: (rows: Scored[]) => Count | string
}

/** Schreibweise egal: Groß und klein, Fettdruck und geschützte Leerzeichen zählen nicht. */
function plain(text: string): string {
  return text.replaceAll('*', '').replace(/\s+/g, ' ').toLowerCase()
}

/** Belegprüfung wie in `experiments/quotes/run.ts`: Es genügt, die Stelle zu berühren. */
function score(split: Split, row: AnswerRow, c: EvalCase, judgement: JudgeRow | null): Scored {
  const text = plain(answerText(row))
  const contains = (part: string) => text.includes(plain(part))
  const failed = row.error !== null
  return {
    row,
    c,
    failed,
    judgement,
    evidence: c.evidence.map((e) => {
      const from = split.documents.get(e.document)?.indexOf(e.quote) ?? -1
      if (from === -1) throw new Error(`${c.id}: Belegstelle ${e.id} fehlt im Dokument`)
      const to = from + e.quote.length
      const touches = (r: { document: string | null; start: number | null; end: number | null }) =>
        r.document === e.document && (r.start ?? 0) < to && (r.end ?? 0) > from
      return {
        inContext: row.passages.some(touches),
        cited: !failed && row.segments.some((s) => s.citations.some((q) => q.valid && touches(q))),
      }
    }),
    facts: c.expected.facts.every((group) => group.some(contains)),
    forbidden: c.expected.forbidden.some(contains),
  }
}

function sum(rows: Scored[], count: (s: Scored) => Partial<Count>): Count {
  const total: Count = { hit: 0, total: 0, failed: 0, unjudgeable: 0, missing: 0 }
  for (const s of rows) {
    const part = count(s)
    for (const key of Object.keys(total) as (keyof Count)[]) total[key] += part[key] ?? 0
  }
  return total
}

/** Zählt Antworten, für die `applies` gilt. */
function answers(
  label: string,
  judged: boolean,
  applies: (s: Scored) => boolean,
  result: (s: Scored) => CriterionResult,
): Metric {
  return {
    label,
    judged,
    measure: (rows) =>
      sum(rows.filter(applies), (s) => {
        if (s.failed) return { total: 1, failed: 1 }
        const r = result(s)
        if (r === 'nicht bewertbar') return { unjudgeable: 1 }
        if (r === 'ohne Urteil') return { missing: 1 }
        if (r === 'nicht zutreffend') return {}
        return { hit: Number(r), total: 1 }
      }),
  }
}

const correct = (s: Scored): Result => {
  if (!s.judgement) return 'ohne Urteil'
  return isCorrect(s.judgement, s.c.expected.status) ?? 'nicht bewertbar'
}

/** Ein Teilurteil für sich, unabhängig von den anderen. */
function criterion<C extends Criterion>(
  label: string,
  name: C,
  result: (value: Extract<JudgeRow[C], { ok: true }>['value'], s: Scored) => CriterionResult,
): Metric {
  return answers(
    label,
    true,
    () => true,
    (s) => {
      if (!s.judgement) return 'ohne Urteil'
      const verdict = s.judgement[name]
      return verdict.ok ? result(verdict.value, s) : 'nicht bewertbar'
    },
  )
}

function support(label: string, wanted: Support): Metric {
  return {
    label,
    judged: true,
    measure: (rows) =>
      sum(rows, (s) => {
        if (s.failed) return {}
        const cited = s.row.segments.filter((segment) => segment.citations.length > 0).length
        if (!s.judgement) return { missing: cited }
        const { support: verdict } = s.judgement
        if (!verdict.ok) return { unjudgeable: cited }
        return { hit: verdict.value.filter((v) => v.supported === wanted).length, total: cited }
      }),
  }
}

const hasStatus =
  (status: Status) =>
  (s: Scored): Result => {
    if (!s.judgement) return 'ohne Urteil'
    return s.judgement.status.ok ? s.judgement.status.value === status : 'nicht bewertbar'
  }
const expects = (status: Status) => (s: Scored) => s.c.expected.status === status
const statusMetric = (label: string, applies: (s: Scored) => boolean, status: Status) =>
  answers(label, true, applies, hasStatus(status))

function unjudgeable(label: string, name: Criterion): Metric {
  return {
    label: `Nicht bewertbar: ${label}`,
    judged: true,
    measure: (rows) =>
      sum(rows, ({ judgement }) =>
        judgement ? { hit: Number(!judgement[name].ok), total: 1 } : {},
      ),
  }
}

export function median(values: number[]): number | null {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = sorted.length / 2
  const low = sorted[Math.ceil(middle) - 1]
  const high = sorted[Math.floor(middle)]
  return low === undefined || high === undefined ? null : (low + high) / 2
}

function seconds(label: string, value: (row: AnswerRow) => number | null): Metric {
  return {
    label,
    judged: false,
    measure: (rows) => {
      const ms = rows.flatMap((s) => (s.failed ? [] : (value(s.row) ?? [])))
      const m = median(ms)
      return m === null ? '–' : `${(m / 1000).toFixed(1)} s (${ms.length} Antworten)`
    },
  }
}

function tokens(label: string, value: (row: AnswerRow) => number | null): Metric {
  return {
    label,
    judged: false,
    measure: (rows) => {
      const known = rows.flatMap((s) => value(s.row) ?? [])
      const total = known.reduce((a, b) => a + b, 0)
      return known.length === 0 ? '–' : `${total} (${known.length} von ${rows.length} Antworten)`
    },
  }
}

const METRICS: Metric[] = [
  {
    label: 'Gescheiterte Antworten',
    judged: false,
    measure: (rows) => sum(rows, (s) => ({ hit: Number(s.failed), total: 1 })),
  },
  answers(
    'Unvollständige Antworten (abgeschnitten, abgelehnt)',
    false,
    () => true,
    (s) => s.row.stop !== 'fertig',
  ),
  {
    label: 'Belegstellen im Kontext (bei A trivial: alle Dokumente im Kontext)',
    judged: false,
    measure: (rows) =>
      sum(rows, (s) => ({
        hit: s.evidence.filter((e) => e.inContext).length,
        total: s.evidence.length,
      })),
  },
  {
    label: 'Belegstellen zitiert',
    judged: false,
    measure: (rows) =>
      sum(rows, (s) => ({
        hit: s.evidence.filter((e) => e.cited).length,
        total: s.evidence.length,
        failed: Number(s.failed && s.evidence.length > 0),
      })),
  },
  answers(
    'Antworten mit allen Faktengruppen',
    false,
    (s) => s.c.expected.facts.length > 0,
    (s) => s.facts,
  ),
  answers(
    'Antworten mit verbotener Zeichenkette',
    false,
    (s) => s.c.expected.forbidden.length > 0,
    (s) => s.forbidden,
  ),
  {
    label: 'Ungültige Zitate',
    judged: false,
    measure: (rows) =>
      sum(rows, (s) => {
        if (s.failed) return {}
        const all = s.row.segments.flatMap((segment) => segment.citations)
        return { hit: all.filter((q) => !q.valid).length, total: all.length }
      }),
  },
  {
    label: 'Segmente ohne Zitat (auch Enthaltungen)',
    judged: false,
    measure: (rows) =>
      sum(rows, (s) => {
        if (s.failed) return {}
        const { segments } = s.row
        return {
          hit: segments.filter((segment) => segment.citations.length === 0).length,
          total: segments.length,
        }
      }),
  },
  tokens('Eingabetokens, Summe', (r) => r.inputTokens),
  tokens('Ausgabetokens, Summe', (r) => r.outputTokens),
  seconds('Suche, Median', (r) => (r.searchStatus === null ? null : r.searchMs)),
  seconds('Erstes Zeichen, Median, mit Suche', (r) => r.firstTextMs),
  seconds('Dauer, Median, mit Suche', (r) => r.totalMs),

  answers('Richtig', true, () => true, correct),
  ...CATEGORIES.map((category) =>
    answers(`Richtig: ${category}`, true, (s) => s.c.category === category, correct),
  ),
  criterion('Kriterium: Status wie erwartet', 'status', (v, s) => v === s.c.expected.status),
  criterion('Kriterium: nichts Wesentliches fehlt', 'missing', (v) => v.length === 0),
  criterion('Kriterium: nichts Falsches behauptet', 'wrong', (v) => v.length === 0),
  criterion('Kriterium: Einschränkungen beachtet (wo zutreffend)', 'limits', ({ respected }) =>
    respected === 'nicht zutreffend' ? respected : respected === 'ja',
  ),
  criterion('Kriterium: Schlussfolgerung zulässig', 'conclusion', (v) => v.allowed),
  statusMetric('Konflikte erkannt', expects('widerspruch'), 'widerspruch'),
  statusMetric('Konflikte nur als zu-klären gemeldet', expects('widerspruch'), 'zu-klären'),
  statusMetric('Falsche Konflikte', expects('beantwortet'), 'widerspruch'),
  statusMetric(
    'Falsche Konflikte, davon Scheinwidersprüche',
    (s) => expects('beantwortet')(s) && s.c.category === 'scheinwiderspruch',
    'widerspruch',
  ),
  statusMetric('Fälschlich zu-klären', expects('beantwortet'), 'zu-klären'),
  statusMetric('Zu-klären erkannt', expects('zu-klären'), 'zu-klären'),
  statusMetric('Zu-klären als Konflikt gemeldet', expects('zu-klären'), 'widerspruch'),
  statusMetric('Richtig enthalten', expects('keine-antwort'), 'keine-antwort'),
  statusMetric('Fälschlich enthalten', (s) => !expects('keine-antwort')(s), 'keine-antwort'),
  support('Gestützte Segmente (von denen mit Zitat)', 'ja'),
  support('Teilweise gestützte Segmente', 'teilweise'),
  support('Nicht gestützte Segmente', 'nein'),
  unjudgeable('Status', 'status'),
  unjudgeable('Fehlendes', 'missing'),
  unjudgeable('Falsches', 'wrong'),
  unjudgeable('Einschränkungen', 'limits'),
  unjudgeable('Schlussfolgerung', 'conclusion'),
  unjudgeable('Stützung', 'support'),
]

export interface MetricRow {
  label: string
  judged: boolean
  /** Je Variante der Wert über alle Läufe und der Wert jedes Laufs. */
  values: Record<string, { all: Count | string; runs: (Count | string)[] }>
}

export interface Report {
  variants: string[]
  runs: number[]
  cases: number
  /** Steht ganz oben: Was den Vergleich einschränkt. */
  warnings: string[]
  metrics: MetricRow[]
  /** Fälle, deren Urteil zwischen den Läufen wechselt, je Lauf das Urteil. */
  changing: { caseId: string; variant: string; what: 'richtig' | 'Status'; verdicts: string[] }[]
  /** Fälle, in denen von zwei Varianten nur eine in der Mehrheit der Läufe richtig ist. */
  onlyCorrect: { winner: string; loser: string; caseIds: string[] }[]
  /** Mehrheit hängt an fehlenden oder nicht bewertbaren Urteilen. */
  undecided: { caseId: string; variant: string }[]
}

const unique = <T>(values: T[]) => [...new Set(values)]

export function evaluate(split: Split, log: AnswerLog, judge: JudgeLog | null): Report {
  const cases = new Map(allCases(split).map((c) => [c.id, c]))
  const titles = documentTitles(split)
  const judgements = new Map(judge?.rows.map((j) => [rowKey(j), j]))
  let stale = 0
  const scored = log.rows.map((row) => {
    const c = cases.get(row.caseId)
    if (!c) throw new Error(`Unbekannter Fall ${row.caseId}`)
    const known = judgements.get(rowKey(row))
    const valid = known?.inputHash === hashOf(judgeInput(row, c, titles))
    if (known && !valid) stale++
    return score(split, row, c, known && valid ? known : null)
  })
  const byKey = new Map(scored.map((s) => [rowKey(s.row), s]))

  // Erwartet wird jede Kombination, die Optionen oder Zeilen nennen.
  const variants = unique([...log.options.variants, ...log.rows.map((r) => r.variant)])
  const lastRun = Math.max(log.options.runs, ...log.rows.map((r) => r.run))
  const runs = Array.from({ length: lastRun }, (_, i) => i + 1)
  const caseIds = unique([...log.options.caseIds, ...log.rows.map((r) => r.caseId)])

  const warnings: string[] = []
  const expected = caseIds.length * runs.length
  for (const variant of variants) {
    const own = scored.filter((s) => s.row.variant === variant)
    if (own.length < expected) {
      warnings.push(
        `VERGLEICH UNVOLLSTÄNDIG: Variante ${variant} hat ${own.length} von ${expected} Antworten.`,
      )
    }
    const failed = own.filter((s) => s.failed).length
    if (failed > 0) {
      warnings.push(
        `Variante ${variant}: ${failed} von ${own.length} Antworten gescheitert. Sie bleiben im Nenner.`,
      )
    }
  }
  if (judge) {
    const open = scored.filter((s) => !s.failed && !s.judgement).length
    if (open > 0) warnings.push(`BEWERTUNG UNVOLLSTÄNDIG: ${open} Antworten ohne Urteil.`)
    if (stale > 0) {
      warnings.push(`${stale} Urteile gelten nicht mehr, weil sich Antwort oder Fall geändert hat.`)
    }
    if (judge.meta.judge === log.meta.model) {
      warnings.push('Das Antwortmodell bewertet sich selbst. Das ist kein unabhängiges Urteil.')
    }
  } else warnings.push('Ohne Richterdatei: nur Werte, die Code prüft.')

  const report: Report = {
    variants,
    runs,
    cases: caseIds.length,
    warnings,
    metrics: METRICS.filter((m) => judge !== null || !m.judged).map(
      ({ label, judged, measure }) => ({
        label,
        judged,
        values: Object.fromEntries(
          variants.map((variant) => {
            const own = scored.filter((s) => s.row.variant === variant)
            return [
              variant,
              {
                all: measure(own),
                runs: runs.map((run) => measure(own.filter((s) => s.row.run === run))),
              },
            ]
          }),
        ),
      }),
    ),
    changing: [],
    onlyCorrect: [],
    undecided: [],
  }
  if (judge) compareVerdicts(report, byKey, caseIds)
  return report
}

function compareVerdicts(report: Report, byKey: Map<string, Scored>, caseIds: string[]): void {
  const { variants, runs } = report
  /** Fehlt die Mehrheit nur wegen offener Urteile, ist sie null. */
  const majority = new Map<string, boolean | null>()
  for (const caseId of caseIds) {
    for (const variant of variants) {
      const own = runs.map((run) => byKey.get(rowKey({ caseId, variant, run })))
      const results = own.map((s): Result => (!s ? 'ohne Urteil' : s.failed ? false : correct(s)))
      const yes = results.filter((r) => r === true).length
      const unknown = results.filter((r) => typeof r === 'string').length
      const half = runs.length / 2
      const decided = yes > half ? true : yes + unknown > half ? null : false
      majority.set(`${caseId}/${variant}`, decided)
      if (decided === null) report.undecided.push({ caseId, variant })

      if (results.includes(true) && results.includes(false)) {
        const verdicts = results.map((r, i) =>
          own[i]?.failed ? 'gescheitert' : typeof r === 'string' ? r : r ? 'ja' : 'nein',
        )
        report.changing.push({ caseId, variant, what: 'richtig', verdicts })
      }
      const statuses = own.map((s) => {
        if (s?.failed) return 'gescheitert'
        if (!s?.judgement) return 'ohne Urteil'
        return s.judgement.status.ok ? s.judgement.status.value : 'nicht bewertbar'
      })
      const known = own.flatMap((s) =>
        s && !s.failed && s.judgement?.status.ok ? [s.judgement.status.value] : [],
      )
      if (new Set(known).size > 1) {
        report.changing.push({ caseId, variant, what: 'Status', verdicts: statuses })
      }
    }
  }
  for (const winner of variants) {
    for (const loser of variants) {
      if (winner === loser) continue
      const only = caseIds.filter(
        (id) =>
          majority.get(`${id}/${winner}`) === true && majority.get(`${id}/${loser}`) === false,
      )
      report.onlyCorrect.push({ winner, loser, caseIds: only })
    }
  }
}

export function formatCount(value: Count | string): string {
  if (typeof value === 'string') return value
  const notes = [
    value.failed > 0 && `${value.failed} gescheitert`,
    value.unjudgeable > 0 && `dazu ${value.unjudgeable} nicht bewertbar`,
    value.missing > 0 && `dazu ${value.missing} ohne Urteil`,
  ].filter(Boolean)
  const main = value.total === 0 ? '–' : `${value.hit} von ${value.total}`
  return notes.length > 0 ? `${main} (${notes.join(', ')})` : main
}

function table(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n')
}

export function renderReport(report: Report): string {
  const { variants, runs, metrics } = report
  const rows = (judged: boolean, cell: (m: MetricRow, variant: string) => string) =>
    metrics
      .filter((m) => m.judged === judged)
      .map((m) => [m.label, ...variants.map((v) => cell(m, v))])
  const all = (m: MetricRow, v: string) => formatCount(m.values[v]?.all ?? '–')
  const perRun = (m: MetricRow, v: string) => (m.values[v]?.runs ?? []).map(formatCount).join(' · ')
  const head = ['Messwert', ...variants]
  const judged = metrics.some((m) => m.judged)
  const parts = [
    ...report.warnings.map((w) => `> **${w}**`),
    `${report.cases} Fälle, ${runs.length} Läufe, Varianten ${variants.join(', ')}. „x von y“ zählt über alle Läufe.`,
    '## Per Code geprüft',
    table(head, rows(false, all)),
  ]
  if (judged) parts.push('## Vom Richter bewertet', table(head, rows(true, all)))
  parts.push(
    `## Je Lauf (${runs.map((r) => `Lauf ${r}`).join(' · ')})`,
    table(head, [...rows(false, perRun), ...rows(true, perRun)]),
  )
  if (judged) {
    const list = (items: string[]) => items.map((i) => `- ${i}`).join('\n') || 'Keine.'
    parts.push(
      '## Urteil wechselt zwischen den Läufen',
      list(
        report.changing.map(
          (c) => `${c.caseId}, ${c.variant}, ${c.what}: ${c.verdicts.join(' · ')}`,
        ),
      ),
      '## Nur eine Variante in der Mehrheit der Läufe richtig',
      list(
        report.onlyCorrect.map(
          (o) =>
            `${o.winner} richtig, ${o.loser} nicht: ${o.caseIds.length} von ${report.cases}` +
            (o.caseIds.length > 0 ? ` (${o.caseIds.join(', ')})` : ''),
        ),
      ),
    )
    if (report.undecided.length > 0) {
      parts.push(
        `Mehrheit offen, weil Urteile fehlen: ${report.undecided.map((u) => `${u.caseId} (${u.variant})`).join(', ')}`,
      )
    }
  }
  return `${parts.join('\n\n')}\n`
}
