/**
 * Vergleicht Richterfassungen auf denselben Antworten. Ohne Netz, liest auch das erste Urteilsformat.
 *
 * node experiments/variants/pruefung/fassungen.ts <Antwortdatei> <Urteile>... [--einzeln]
 *
 * Die Auswertung der Zusätze braucht die Einzelbefunde und gilt nur für die letzte genannte Datei.
 */
import { readFileSync } from 'node:fs'
import { devSplit } from '../cli.ts'
import {
  type AnswerRow,
  allCases,
  isCorrect,
  type JudgeRow,
  readAnswers,
  rowKey,
} from '../format.ts'

type Outcome = { correct: boolean | null; why: string }
type OldRow = {
  correct: { ok: true; value: { correct: boolean; reason: string } } | { ok: false; reason: string }
}
type Claim = { teil: 'kern' | 'zusatz'; urteil: string; satz: string; grund: string }
type Part<T> = { ok: true; value: T } | { ok: false; reason: string }
type Findings = { claims: Part<Claim[]>; core: Part<boolean> }

const args = process.argv.slice(2)
const single = args.includes('--einzeln')
const [answerPath, ...judgePaths] = args.filter((a) => a !== '--einzeln')
if (!answerPath || judgePaths.length === 0) throw new Error('Aufruf: … <Antworten> <Urteile>...')

const expected = new Map(allCases(devSplit()).map((c) => [c.id, c.expected.status]))
const answers = readAnswers(answerPath).rows

function outcome(row: JudgeRow | (OldRow & { caseId: string })): Outcome {
  if ('correct' in row) {
    return row.correct.ok
      ? { correct: row.correct.value.correct, why: row.correct.value.reason }
      : { correct: null, why: row.correct.reason }
  }
  const status = expected.get(row.caseId)
  if (!status) throw new Error(`Unbekannter Fall ${row.caseId}`)
  const why = [
    row.status.ok && row.status.value !== status ? `Status ${row.status.value}` : '',
    row.missing.ok ? row.missing.value.map((m) => `fehlt: ${m}`).join('; ') : row.missing.reason,
    row.wrong.ok ? row.wrong.value.map((m) => `falsch: ${m}`).join('; ') : row.wrong.reason,
    row.limits.ok
      ? row.limits.value.respected === 'nein'
        ? `Einschränkung: ${row.limits.value.reason}`
        : ''
      : row.limits.reason,
    row.conclusion.ok ? row.conclusion.value.reason : row.conclusion.reason,
  ]
  return { correct: isCorrect(row, status), why: why.filter(Boolean).join(' | ') }
}

/** Zeilen einer Urteilsdatei ohne Formprüfung: Das erste Format kennt `format.ts` nicht mehr. */
function load(path: string) {
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
  const rows = lines.map((l) => JSON.parse(l)).filter((r) => r.type !== 'meta')
  return new Map<string, JudgeRow>(rows.map((r) => [rowKey(r), r]))
}

const word = (v: boolean | null | undefined) =>
  v === undefined ? 'ohne' : v === null ? 'offen' : v ? 'richtig' : 'falsch'
const judges = judgePaths.map((path) => ({
  name: path.replace(/^.*-([0-9a-f]{8})\.jsonl$/, '$1'),
  rows: load(path),
}))
const verdicts = judges.map(({ name, rows }) => ({
  name,
  of: new Map([...rows].map(([key, row]) => [key, outcome(row as never)])),
}))

for (const { name, of } of verdicts) {
  for (const variant of ['A', 'B']) {
    const own = answers.filter((a) => a.variant === variant)
    const count = (w: string) => own.filter((a) => word(of.get(rowKey(a))?.correct) === w).length
    console.log(
      `${name} ${variant}: ${['richtig', 'falsch', 'offen', 'ohne'].map((w) => `${w} ${count(w)}`).join(', ')}`,
    )
  }
}

for (const [i, next] of verdicts.entries()) {
  const before = verdicts[i - 1]
  if (!before) continue
  const cells = new Map<string, number>()
  console.log(`\n${before.name} → ${next.name}`)
  for (const a of answers) {
    const [x, y] = [before.of.get(rowKey(a)), next.of.get(rowKey(a))]
    if (!x || !y) continue
    const cell = `${word(x.correct)} → ${word(y.correct)}`
    cells.set(cell, (cells.get(cell) ?? 0) + 1)
    if (single && x.correct !== y.correct) {
      console.log(
        `- ${rowKey(a)}: ${cell}\n    vorher: ${x.why || '–'}\n    jetzt: ${y.why || '–'}`,
      )
    }
  }
  console.log(
    [...cells]
      .sort()
      .map(([k, n]) => `${k}: ${n}`)
      .join('\n'),
  )
}

/** Rangkorrelation nach Spearman, gleiche Werte bekommen den mittleren Rang. */
function spearman(xs: number[], ys: number[]): number {
  const ranks = (v: number[]) =>
    v.map((x) => v.filter((y) => y < x).length + (v.filter((y) => y === x).length + 1) / 2)
  const [a, b] = [ranks(xs), ranks(ys)]
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length
  const [ma, mb] = [mean(a), mean(b)]
  const sum = (f: (i: number) => number) => a.reduce((s, _, i) => s + f(i), 0)
  const da = (i: number) => (a[i] as number) - ma
  const db = (i: number) => (b[i] as number) - mb
  return sum((i) => da(i) * db(i)) / Math.sqrt(sum((i) => da(i) ** 2) * sum((i) => db(i) ** 2))
}

const last = judges.at(-1)
const detailed = answers.flatMap((answer: AnswerRow) => {
  const row = last?.rows.get(rowKey(answer))
  const detail = row?.detail as Findings | undefined
  if (!row || !detail?.claims?.ok) return []
  const claims = detail.claims.value
  const of = (urteil: string) => claims.filter((c) => c.urteil === urteil)
  return [
    {
      key: rowKey(answer),
      variant: answer.variant,
      core: detail.core.ok ? detail.core.value : null,
      correct: outcome(row).correct,
      refutedExtra: of('widerlegt').filter((c) => c.teil === 'zusatz'),
      refutedCore: of('widerlegt').filter((c) => c.teil === 'kern'),
      unsupported: of('nicht-belegt').length,
      bad: of('nicht-belegt').length + of('widerlegt').length,
      sentences: claims.filter((c) => c.urteil !== 'ohne-aussage').length,
      length: answer.segments.reduce((n, s) => n + s.text.length, 0),
    },
  ]
})
if (detailed.length > 0) console.log(`\nZusätze nach ${last?.name}`)
for (const variant of ['A', 'B']) {
  const own = detailed.filter((d) => d.variant === variant)
  if (own.length === 0) continue
  const sum = (f: (d: (typeof own)[number]) => number) => own.reduce((s, d) => s + f(d), 0)
  const onlyExtra = own.filter((d) => d.core === true && d.correct === false)
  const lengths = own.map((d) => d.length).sort((a, b) => a - b)
  console.log(`${variant} (${own.length} Antworten)`)
  console.log(`  Kern richtig ${own.filter((d) => d.core === true).length}`)
  console.log(
    `  Kern richtig, Antwort falsch ${onlyExtra.length}: ${onlyExtra.map((d) => d.key).join(', ')}`,
  )
  console.log(
    `  Sätze ${sum((d) => d.sentences)}, widerlegt im Kern ${sum((d) => d.refutedCore.length)}, widerlegt im Zusatz ${sum((d) => d.refutedExtra.length)}, nicht belegt ${sum((d) => d.unsupported)}`,
  )
  console.log(`  Zeichen, Median ${lengths[Math.floor(lengths.length / 2)]}`)
  const share = own.filter((d) => d.sentences > 0)
  console.log(
    `  Spearman Länge gegen Zahl nicht belegter oder widerlegter Sätze ${spearman(
      own.map((d) => d.length),
      own.map((d) => d.bad),
    ).toFixed(2)}, gegen deren Anteil ${spearman(
      share.map((d) => d.length),
      share.map((d) => d.bad / d.sentences),
    ).toFixed(2)}`,
  )
}
