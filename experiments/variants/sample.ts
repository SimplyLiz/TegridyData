/** Stichprobe für die Prüfung von Hand, ohne Variante. Der Schlüssel steht in einer eigenen Datei. */
import type { Split } from '../../evals/load.ts'
import { CATEGORIES } from '../../evals/schema.ts'
import { type AnswerRow, allCases, documentTitles, type JudgeRow, rowKey } from './format.ts'
import { judgeInput, shuffled } from './judge.ts'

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
): { markdown: string; key: Record<string, { caseId: string; variant: string; run: number }> } {
  const cases = new Map(allCases(split).map((c) => [c.id, c]))
  const titles = documentTitles(split)
  const verdicts = new Map(judgements.map((j) => [rowKey(j), j]))
  const key: Record<string, { caseId: string; variant: string; run: number }> = {}
  const parts = sample.map((row, i) => {
    const c = cases.get(row.caseId)
    const j = verdicts.get(rowKey(row))
    if (!c || !j) throw new Error(`${row.caseId}: Fall oder Urteil fehlt`)
    const nr = i + 1
    key[nr] = { caseId: row.caseId, variant: row.variant, run: row.run }
    const supported = new Map(
      j.support.ok ? j.support.value.map((s) => [s.segment, s.supported ? 'ja' : 'nein']) : [],
    )
    const segments = judgeInput(row, c, titles).segments.flatMap((s, n) => {
      if (!s.cited) return []
      const quotes = s.quotes.map((q) => `„${q.title}“:\n\n${quote(q.quoted)}`)
      return [
        `**Abschnitt:**\n\n${quote(s.text)}`,
        ...(quotes.length > 0 ? quotes : ['Alle Zitate ungültig.']),
        `Gestützt laut Richter: ${supported.get(n) ?? 'nicht bewertbar'}. Von Hand: ____`,
      ]
    })
    const correct = j.correct.ok
      ? `${j.correct.value.correct ? 'ja' : 'nein'} (${j.correct.value.reason})`
      : 'nicht bewertbar'
    return [
      `## ${nr}. ${c.id} (${c.category})`,
      `**Frage:** ${c.question}`,
      `**Soll** (${c.expected.status}): ${c.expected.answer}`,
      `**Antwort:**\n\n${quote(row.segments.map((s) => s.text).join(''))}`,
      '| | Richter | Von Hand |\n|---|---|---|\n' +
        `| Status | ${j.status.ok ? j.status.value : 'nicht bewertbar'} | |\n` +
        `| Richtig | ${correct.replace(/\s+/g, ' ').replaceAll('|', '\\|')} | |`,
      ...segments,
      'Bemerkung: ____',
    ].join('\n\n')
  })
  const head =
    '# Stichprobe von Hand\n\nStatus: beantwortet, widerspruch, zu-klären oder keine-antwort. ' +
    'Den Schlüssel erst öffnen, wenn alles ausgefüllt ist.'
  return { markdown: `${[head, ...parts].join('\n\n')}\n`, key }
}
