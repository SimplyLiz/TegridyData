/** Rohdaten als JSONL, daraus nach jedem Eintrag der Bericht. Ein Absturz verliert so nichts. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Check } from './checks.ts'

export interface Entry {
  type: 'entry'
  at: string
  step: string
  /** Innerhalb des Schritts eindeutig. Ein späterer Eintrag mit demselben Titel ersetzt ihn im Bericht. */
  title: string
  seconds: number
  checks: Check[]
  notes: string[]
  screenshots: string[]
  answer?: {
    question: string
    text: string
    model: string
    citations: string[]
    conflicts: string[]
  }
  /** Unverändert vom Server, nur in der JSONL-Datei. */
  raw?: unknown
}
export interface RunStart {
  type: 'run'
  at: string
  commit: string
  baseUrl: string
  notebook: string
  from: string | null
}
export interface RunEnd {
  type: 'end'
  at: string
  /** null: bis zum Ende gelaufen. */
  aborted: string | null
}
type Line = Entry | RunStart | RunEnd

const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|')
const seconds = (n: number) => (n < 90 ? `${Math.round(n)} s` : `${(n / 60).toFixed(1)} min`)

export function renderReport(lines: readonly Line[], steps: readonly string[]): string {
  const entries = new Map<string, Entry>()
  let replaced = 0
  for (const line of lines) {
    if (line.type !== 'entry') continue
    const key = `${line.step}\n${line.title}`
    if (entries.has(key)) replaced++
    entries.set(key, line)
  }
  const all = [...entries.values()]
  const checks = all.flatMap((entry) => entry.checks)
  const failed = checks.filter((check) => !check.pass).length
  const models = [...new Set(all.flatMap(({ answer }) => (answer ? [answer.model] : [])))]
  const out = [
    '# Novara live run',
    '',
    `**${checks.length - failed} of ${checks.length} checks passed, ${failed} deviations.** Language model: ${models.join(', ') || 'no answer yet'}.`,
    '',
    'Matching strings do not prove that an answer is correct. Read the answers below as well.',
    '',
    '| Run | Started | Commit | Server | Notebook | Outcome |',
    '|---|---|---|---|---|---|',
  ]
  const runs = lines.filter((line) => line.type !== 'entry')
  runs.forEach((run, i) => {
    if (run.type !== 'run') return
    const end = runs[i + 1]
    const outcome =
      end?.type === 'end'
        ? end.aborted
          ? `aborted: ${end.aborted}`
          : 'completed'
        : 'no end recorded'
    const start = run.from ? `${run.at}, from ${run.from}` : run.at
    const cells = ['', start, run.commit, run.baseUrl, run.notebook, outcome]
    out.push(`|${cells.map((text) => ` ${cell(text)} `).join('|')}|`)
  })
  if (replaced > 0)
    out.push(
      '',
      `${replaced} entries were repeated. The report shows the latest, the JSONL has all.`,
    )

  for (const step of steps) {
    const own = all.filter((entry) => entry.step === step)
    out.push('', `## ${step}`, '')
    if (own.length === 0) {
      out.push('Not run.')
      continue
    }
    out.push('| | Check | Expected | Actual | Result |', '|---|---|---|---|---|')
    for (const { title, checks } of own)
      for (const { name, expected, actual, pass } of checks)
        out.push(
          `| ${cell(title)} | ${cell(name)} | ${cell(expected)} | ${cell(actual)} | ${pass ? 'pass' : '**DEVIATION**'} |`,
        )
    for (const { title, seconds: took, notes, screenshots, answer } of own) {
      out.push('', `**${title}** (${seconds(took)})`, '')
      if (answer) {
        out.push(
          `- Question: ${cell(answer.question)}`,
          `- Answer: ${cell(answer.text) || '(empty)'}`,
        )
        out.push(...answer.citations.map((text) => `- Cited: ${cell(text)}`))
        out.push(...answer.conflicts.map((text) => `- Conflict shown: ${cell(text)}`))
      }
      out.push(...notes.map((note) => `- Note: ${cell(note)}`))
      out.push(...screenshots.map((file) => `- Screenshot: [${file}](${file})`))
    }
  }

  out.push('', '## Deviations', '')
  if (failed === 0) out.push('None.')
  for (const { step, title, checks } of all)
    for (const { name, expected, actual, pass, details = [] } of checks) {
      if (pass) continue
      out.push(`### ${step}: ${cell(title)}, ${cell(name)}`, '')
      out.push(`- Expected: ${cell(expected)}`, `- Actual: ${cell(actual)}`)
      out.push(...details.map((text) => `- ${cell(text)}`), '')
    }
  return `${out.join('\n').trimEnd()}\n`
}

export class Recorder {
  readonly dir: string
  readonly #jsonl: string
  readonly #lines: Line[]
  readonly #steps: readonly string[]
  readonly #clean: (text: string) => string

  /** `clean` läuft über jede geschriebene Zeile, damit das Passwort nirgends landet. */
  constructor(dir: string, steps: readonly string[], clean: (text: string) => string) {
    this.dir = dir
    this.#steps = steps
    this.#clean = clean
    this.#jsonl = join(dir, 'raw.jsonl')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const before = existsSync(this.#jsonl) ? readFileSync(this.#jsonl, 'utf8') : ''
    this.#lines = before.split('\n').flatMap((line) => parse(line))
    if (before !== '' && !before.endsWith('\n')) appendFileSync(this.#jsonl, '\n')
  }

  get isEmpty(): boolean {
    return this.#lines.length === 0
  }

  get deviations(): number {
    const latest = new Map<string, Entry>()
    for (const line of this.#lines)
      if (line.type === 'entry') latest.set(`${line.step}\n${line.title}`, line)
    return [...latest.values()].flatMap((e) => e.checks).filter((check) => !check.pass).length
  }

  add(line: Line): void {
    const json = this.#clean(JSON.stringify(line))
    appendFileSync(this.#jsonl, `${json}\n`)
    this.#lines.push(JSON.parse(json) as Line)
    writeFileSync(join(this.dir, 'report.md'), renderReport(this.#lines, this.#steps))
  }
}

/** Nach einem Absturz mitten im Schreiben ist die letzte Zeile unvollständig. */
function parse(line: string): Line[] {
  try {
    return line ? [JSON.parse(line) as Line] : []
  } catch {
    return []
  }
}
