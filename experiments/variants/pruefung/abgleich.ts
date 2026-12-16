/**
 * Vergleicht eine ausgefüllte Stichprobe mit dem Richter. Ohne Netz.
 *
 * node experiments/variants/pruefung/abgleich.ts <ausgefüllte Stichprobe> <Schlüssel> [--einzeln]
 */
import { readFileSync } from 'node:fs'
import { isCorrect, type JudgeRow, type Status, type Support } from '../format.ts'
import type { SampleKey } from '../sample.ts'

export interface Filled {
  nr: number
  caseId: string
  expected: Status
  status: string
  missing: string | null
  wrong: string | null
  limits: string
  conclusion: string
  support: { segment: number; supported: Support }[]
  note: string
}

const none = (text: string) => (/^keine\.?$/i.test(text) ? null : text)

/** Wirft, wenn ein Feld leer blieb: Eine Lücke darf nicht als Urteil durchgehen. */
export function parseSample(markdown: string): Filled[] {
  return markdown
    .split(/^(?=## \d+\. )/m)
    .slice(1)
    .map((part) => {
      const head = part.match(/^## (\d+)\. (\S+) \(/)
      const expected = part.match(/^\*\*Soll\*\* \(([^)]+)\):/m)?.[1]
      const field = (name: string) => {
        const value = part.match(new RegExp(`^\\| ${name}.* \\| (.*) \\|$`, 'm'))?.[1]?.trim()
        if (!value) throw new Error(`${head?.[0]}: „${name}“ fehlt`)
        return value
      }
      const support = part
        .split(/^(?=\*\*Abschnitt \d+:\*\*)/m)
        .slice(1)
        .map((block) => {
          const supported = block.match(/^Durch die Zitate gestützt .*: (ja|teilweise|nein)$/m)?.[1]
          if (!supported) throw new Error(`${head?.[0]}: Stützung fehlt`)
          const segment = Number(block.match(/^\*\*Abschnitt (\d+)/)?.[1]) - 1
          return { segment, supported: supported as Support }
        })
      return {
        nr: Number(head?.[1]),
        caseId: head?.[2] as string,
        expected: expected as Status,
        status: field('Status'),
        missing: none(field('Fehlende')),
        wrong: none(field('Falsche')),
        limits: field('Einschränkungen'),
        conclusion: field('Schlussfolgerung'),
        support,
        note: part.match(/^Bemerkung: (.*)$/m)?.[1] ?? '',
      }
    })
}

/** Dieselbe Regel wie `isCorrect` beim Richter. */
export const filledCorrect = (f: Filled): boolean =>
  f.status === f.expected &&
  f.missing === null &&
  f.wrong === null &&
  f.limits !== 'nein' &&
  f.conclusion === 'ja'

type Pair = [filled: string, judge: string]

/** Je Kriterium die beiden Urteile als Wort, der Richter mit „–“, wenn er keines abgab. */
export function pairs(f: Filled, judge: SampleKey['judge']) {
  const yes = (value: boolean) => (value ? 'ja' : 'nein')
  const { status, missing, wrong, limits, conclusion, support } = judge
  const correct = isCorrect(judge as JudgeRow, f.expected)
  const found = new Map(support.ok ? support.value.map((s) => [s.segment, s.supported]) : [])
  return {
    status: [f.status, status.ok ? status.value : '–'] as Pair,
    missing: [yes(f.missing === null), missing.ok ? yes(missing.value.length === 0) : '–'] as Pair,
    wrong: [yes(f.wrong === null), wrong.ok ? yes(wrong.value.length === 0) : '–'] as Pair,
    limits: [f.limits, limits.ok ? limits.value.respected : '–'] as Pair,
    conclusion: [f.conclusion, conclusion.ok ? yes(conclusion.value.allowed) : '–'] as Pair,
    correct: [yes(filledCorrect(f)), correct === null ? '–' : yes(correct)] as Pair,
    support: f.support.map((s): Pair => [s.supported, found.get(s.segment) ?? '–']),
  }
}

if (import.meta.main) {
  const [samplePath, keyPath, flag] = process.argv.slice(2)
  if (!samplePath || !keyPath) throw new Error('Aufruf: … <Stichprobe> <Schlüssel> [--einzeln]')
  const key = JSON.parse(readFileSync(keyPath, 'utf8')) as Record<string, SampleKey>
  const rows = parseSample(readFileSync(samplePath, 'utf8')).map((filled) => {
    const judged = key[filled.nr]
    if (judged?.caseId !== filled.caseId) throw new Error(`Nr. ${filled.nr}: Schlüssel passt nicht`)
    return { filled, judged, pair: pairs(filled, judged.judge) }
  })
  const names = ['status', 'missing', 'wrong', 'limits', 'conclusion', 'correct'] as const
  const agreement = (list: Pair[]) =>
    `${list.filter(([a, b]) => a === b).length} von ${list.filter(([, b]) => b !== '–').length}`
  const matrix = (list: Pair[]) => {
    const counts = new Map<string, number>()
    for (const p of list) counts.set(p.join(' / '), (counts.get(p.join(' / ')) ?? 0) + 1)
    return [...counts].sort().map(([k, n]) => `  ${k}: ${n}`)
  }
  // Nr. 3 und 19 der Kalibrierung waren nicht blind.
  const known = new Set([3, 19])
  const groups = {
    'blind (ohne 3, 19)': rows.filter((r) => !known.has(r.filled.nr)),
    '3 und 19': rows.filter((r) => known.has(r.filled.nr)),
    'blind, nur A': rows.filter((r) => !known.has(r.filled.nr) && r.judged.variant === 'A'),
    'blind, nur B': rows.filter((r) => !known.has(r.filled.nr) && r.judged.variant === 'B'),
  }
  for (const [title, group] of Object.entries(groups)) {
    console.log(`\n## ${title}: ${group.length} Antworten (Stichprobe / Richter)`)
    for (const n of names) console.log(`${n}: ${agreement(group.map((r) => r.pair[n]))}`)
    const support = group.flatMap((r) => r.pair.support)
    console.log(`support: ${agreement(support)}`)
    console.log(['richtig:', ...matrix(group.map((r) => r.pair.correct))].join('\n'))
    console.log(['gestützt:', ...matrix(support)].join('\n'))
  }
  if (flag === '--einzeln') {
    for (const { filled, judged, pair } of rows) {
      const diff = names.filter((n) => pair[n][0] !== pair[n][1])
      const support = pair.support.flatMap(([a, b], i) =>
        a === b ? [] : [`  Abschnitt ${(filled.support[i]?.segment ?? 0) + 1}: ${a} / ${b}`],
      )
      const { status: _, support: __, ...judge } = judged.judge
      console.log(`\n### ${filled.nr} ${filled.caseId} ${judged.variant}${judged.run}`)
      for (const n of diff) console.log(`  ${n}: ${pair[n].join(' / ')}`)
      for (const line of support) console.log(line)
      if (diff.length > 0) {
        if (filled.missing) console.log(`  S fehlt: ${filled.missing}`)
        if (filled.wrong) console.log(`  S falsch: ${filled.wrong}`)
        console.log(`  R: ${JSON.stringify(judge)}`)
      }
      console.log(`  Bemerkung: ${filled.note}`)
    }
  }
}
