/**
 * Stichprobe für die Prüfung von Hand. Variante und Urteile des Richters stehen nur im Schlüssel, einer
 * eigenen Datei.
 */
import type { Split } from '../../evals/load.ts'
import { CATEGORIES } from '../../evals/schema.ts'
import {
  type AnswerRow,
  allCases,
  type Criterion,
  documentTitles,
  isCorrect,
  type JudgeRow,
  rowKey,
} from './format.ts'
import { judgeInput, shuffled } from './judge.ts'

export interface SampleKey {
  caseId: string
  variant: string
  run: number
  /** Null heißt nicht bewertbar. */
  correct: boolean | null
  /** Bei `support` zählt `segment` ab 0, in der Stichprobe heißt es Abschnitt `segment + 1`. */
  judge: Pick<JudgeRow, Criterion>
}

const FIELDS = [
  'Status (beantwortet, widerspruch, zu-klären, keine-antwort)',
  'Fehlende wesentliche Angaben der Sollantwort (Liste oder „keine“)',
  'Falsche Behauptungen, auch erfundene Widersprüche und falsche Rechnungen (Liste oder „keine“)',
  'Einschränkungen beachtet (ja, nein, nicht zutreffend)',
  'Schlussfolgerung zulässig (ja, nein)',
]

export const SAMPLE_SIZE = 20

/** Reihum je Kategorie eine Antwort, zuerst aus Fällen, die noch nicht vorkommen. */
export function chooseSample(answers: AnswerRow[], size = SAMPLE_SIZE): AnswerRow[] {
  const rest = shuffled(answers.filter((a) => a.error === null))
  const chosen: AnswerRow[] = []
  const cases = new Set<string>()
  while (chosen.length < size && rest.length > 0) {
    for (const category of CATEGORIES) {
      if (chosen.length === size) break
      const fresh = rest.findIndex((a) => a.category === category && !cases.has(a.caseId))
      const at = fresh !== -1 ? fresh : rest.findIndex((a) => a.category === category)
      if (at === -1) continue
      const [answer] = rest.splice(at, 1) as [AnswerRow]
      chosen.push(answer)
      cases.add(answer.caseId)
    }
  }
  return shuffled(chosen)
}

const quote = (text: string) =>
  text
    .trim()
    .split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n')

export function renderSample(
  split: Split,
  sample: AnswerRow[],
  judgements: JudgeRow[],
): { markdown: string; key: Record<string, SampleKey> } {
  const cases = new Map(allCases(split).map((c) => [c.id, c]))
  const titles = documentTitles(split)
  const verdicts = new Map(judgements.map((j) => [rowKey(j), j]))
  const key: Record<string, SampleKey> = {}
  const parts = sample.map((row, i) => {
    const c = cases.get(row.caseId)
    const j = verdicts.get(rowKey(row))
    if (!c || !j) throw new Error(`${row.caseId}: Fall oder Urteil fehlt`)
    const nr = i + 1
    const { status, missing, wrong, limits, conclusion, support } = j
    key[nr] = {
      caseId: row.caseId,
      variant: row.variant,
      run: row.run,
      correct: isCorrect(j, c.expected.status),
      judge: { status, missing, wrong, limits, conclusion, support },
    }
    const segments = judgeInput(row, c, titles).segments.flatMap((s, n) => {
      if (!s.cited) return []
      const quotes = s.quotes.map((q) => `„${q.title}“:\n\n${quote(q.quoted)}`)
      return [
        `**Abschnitt ${n + 1}:**\n\n${quote(s.text)}`,
        ...(quotes.length > 0 ? quotes : ['Alle Zitate ungültig.']),
        'Durch die Zitate gestützt (ja, teilweise, nein): ____',
      ]
    })
    return [
      `## ${nr}. ${c.id} (${c.category})`,
      `**Frage:** ${c.question}`,
      `**Soll** (${c.expected.status}): ${c.expected.answer}`,
      `**Antwort:**\n\n${quote(row.segments.map((s) => s.text).join(''))}`,
      ['| Kriterium | Von Hand |', '|---|---|', ...FIELDS.map((f) => `| ${f} | |`)].join('\n'),
      ...segments,
      'Bemerkung: ____',
    ].join('\n\n')
  })
  const head =
    '# Stichprobe von Hand\n\n„Richtig“ ergibt sich aus den Kriterien und wird nicht eingetragen. ' +
    'Den Schlüssel mit Varianten und Urteilen des Richters erst öffnen, wenn alles ausgefüllt ist.'
  return { markdown: `${[head, ...parts].join('\n\n')}\n`, key }
}
