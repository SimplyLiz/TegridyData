import { existsSync, writeFileSync } from 'node:fs'
import type { Split } from '../../evals/load.ts'
import type { EvalCase } from '../../evals/schema.ts'
import type { UsageRecorder } from '../../src/admin/usage.ts'
import type { AnswerModel, AnswerRequest } from '../../src/answer/model.ts'
import { isExactQuote } from '../../src/citations/verify.ts'
import type { Corpus } from './corpus.ts'
import {
  type AnswerMeta,
  type AnswerRow,
  allCases,
  appendLine,
  cutUnfinishedLine,
  describeError,
  hashOf,
  type RunOptions,
  readAnswers,
  rowKey,
  type Segment,
} from './format.ts'
import { type SourcePassage, VARIANTS } from './variants.ts'

const ANSWER_MS = 300_000

/** `recordRequest` bekommt den Text der Anfrage, wie er an den Server geht. */
export type ModelFactory = (
  recordUsage: UsageRecorder,
  recordRequest: (body: string) => void,
) => AnswerModel

/** Gleichmäßig über die Liste und damit über die Familien, statt nur die ersten. */
export function spread<T>(items: T[], count: number): T[] {
  const n = Math.min(count, items.length)
  return Array.from({ length: n }, (_, k) => items[Math.floor((k * items.length) / n)] as T)
}

/** Eine Zahl wählt gleichmäßig aus, sonst gelten die genannten Fälle in der Reihenfolge des Teils. */
export function pickCases(ids: string[], value: string): string[] {
  if (/^\d+$/.test(value)) {
    if (Number(value) < 1) throw new Error('--faelle: ganze Zahl ab 1 oder Fall-IDs erwartet')
    return spread(ids, Number(value))
  }
  const wanted = new Set(value.split(',').map((id) => id.trim()))
  const unknown = [...wanted].filter((id) => !ids.includes(id))
  if (unknown.length > 0) throw new Error(`--faelle: unbekannt ist ${unknown.join(', ')}`)
  return ids.filter((id) => wanted.has(id))
}

/** Regel 2 wie in der App: Das Zitat muss in Passage und Dokument exakt stimmen. */
function checkCitation(
  event: { passage: number; start: number; end: number; quoted: string },
  passages: SourcePassage[],
  documents: Split['documents'],
): Segment['citations'][number] {
  const { quoted } = event
  const source = passages[event.passage]
  const text = source && documents.get(source.document)
  if (source && text !== undefined) {
    const range = { start: source.start + event.start, end: source.start + event.end }
    if (isExactQuote(source.text, event, quoted) && isExactQuote(text, range, quoted)) {
      return { document: source.document, ...range, quoted, valid: true }
    }
  }
  return { document: null, start: null, end: null, quoted, valid: false }
}

/** Wirft nie: Jeder Fehler steht mit Grund in der Zeile. */
async function answerCase(
  deps: { split: Split; corpus: Corpus; createModel: ModelFactory; signal: AbortSignal },
  c: EvalCase,
  variant: string,
  run: number,
): Promise<AnswerRow> {
  const row: AnswerRow = {
    type: 'antwort',
    caseId: c.id,
    category: c.category,
    variant,
    run,
    segments: [],
    passages: [],
    searchStatus: null,
    stop: null,
    error: null,
    searchMs: null,
    firstTextMs: null,
    totalMs: 0,
    inputTokens: null,
    outputTokens: null,
  }
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  let current: Segment = { text: '', citations: [] }
  const endSegment = () => {
    if (current.text !== '' || current.citations.length > 0) row.segments.push(current)
    current = { text: '', citations: [] }
  }
  try {
    const find = VARIANTS.get(variant)
    if (!find) throw new Error(`Unbekannte Variante ${variant}`)
    const found = await deps.corpus.forCase(c, () => find(c, deps.corpus))
    row.searchMs = elapsed()
    row.searchStatus = found.searchStatus
    row.passages = found.passages.map(({ document, start, end }) => ({ document, start, end }))
    if (found.added !== undefined) row.added = found.added
    if (found.notes) row.notes = found.notes
    // Alle Vektoren sind da. `teilweise` heißt hier also: Ein Suchweg fiel aus, gemessen würde der Ausfall.
    if (found.searchStatus !== null && found.searchStatus !== 'ok') {
      throw new Error(`Suche ${found.searchStatus}: ${found.problems.join('; ')}`)
    }
    const model = deps.createModel(
      (usage) => {
        if (usage.purpose !== 'antwort') return
        row.inputTokens =
          usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
        row.outputTokens = usage.outputTokens ?? null
      },
      (body) => {
        row.requestHash = hashOf(body)
      },
    )
    const passages = found.passages.map(({ title, headings, text }) => ({ title, headings, text }))
    // Mit Hinweisen dieselbe Anfrage wie in der App, sonst stehen alle Passagen gleichrangig.
    const own = passages.length - (found.added ?? 0)
    const request: AnswerRequest = {
      question: c.question,
      history: [],
      ...(found.notes
        ? {
            passages: passages.slice(0, own),
            conflicts: { passages: passages.slice(own), notes: found.notes },
          }
        : { passages }),
    }
    const signal = AbortSignal.any([deps.signal, AbortSignal.timeout(ANSWER_MS)])
    for await (const event of model.answer(request, signal)) {
      if (event.type === 'text') {
        row.firstTextMs ??= elapsed()
        current.text += event.text
      } else if (event.type === 'citation') {
        current.citations.push(checkCitation(event, found.passages, deps.split.documents))
      } else if (event.type === 'segment_end') endSegment()
      else row.stop = event.reason
    }
    endSegment()
    if (row.stop === null) row.error = 'Die Antwort ist vorzeitig abgebrochen.'
    else if (row.segments.every((s) => s.text.trim() === '')) {
      row.error = `Das Modell hat keinen Text geliefert (${row.stop}).`
    }
  } catch (error) {
    endSegment()
    row.error = describeError(error)
  }
  row.totalMs = elapsed()
  return row
}

/** Legt die Datei an oder prüft, dass sie zum selben Versuch gehört. Gibt die fertigen Zeilen zurück. */
export function openRun(path: string, meta: AnswerMeta, resume: boolean): Set<string> {
  if (!resume) {
    writeFileSync(path, `${JSON.stringify(meta)}\n`, { flag: 'wx' })
    return new Set()
  }
  if (!existsSync(path)) throw new Error(`${path} fehlt`)
  const log = readAnswers(path)
  const same = {
    model: 'Modell',
    promptHash: 'Prompt-Hash',
    topK: 'TOP_K',
    embedder: 'Embedding-Modell',
    inputHash: 'Dokumente oder Fragen',
    // Ohne C und D ist der Wissensstand egal.
    ...(meta.knowledgeHash !== undefined && { knowledgeHash: 'Erschließen oder Hinweise' }),
  }
  for (const [key, name] of Object.entries(same) as [
    keyof typeof same & keyof AnswerMeta,
    string,
  ][]) {
    if (log.meta[key] !== meta[key]) {
      throw new Error(`Fortsetzen nicht möglich, ${name} anders: ${log.meta[key]} → ${meta[key]}`)
    }
  }
  cutUnfinishedLine(path)
  const { gitSha, startedAt, options } = meta
  appendLine(path, { type: 'fortsetzung', gitSha, startedAt, options })
  return new Set(log.rows.filter((r) => r.error === null).map(rowKey))
}

/**
 * Nacheinander, weil LisaPC einen Slot hat. Die Varianten wechseln sich je Fall ab: Bricht der Lauf
 * ab, fehlt allen gleich viel. Die Reihenfolge rotiert, damit der Prompt-Cache keine bevorzugt.
 */
export async function runVariants(deps: {
  split: Split
  corpus: Corpus
  createModel: ModelFactory
  options: RunOptions
  /** Schlüssel fertiger Zeilen. */
  done: Set<string>
  write: (row: AnswerRow) => void
  signal: AbortSignal
}): Promise<void> {
  const byId = new Map(allCases(deps.split).map((c) => [c.id, c]))
  const { variants, runs, caseIds } = deps.options
  for (let run = 1; run <= runs; run++) {
    for (const [index, caseId] of caseIds.entries()) {
      const c = byId.get(caseId)
      if (!c) throw new Error(`Unbekannter Fall ${caseId}`)
      const first = (index + run - 1) % variants.length
      for (const variant of [...variants.slice(first), ...variants.slice(0, first)]) {
        if (deps.done.has(rowKey({ caseId, variant, run }))) continue
        const row = await answerCase(deps, c, variant, run)
        // Von Hand abgebrochen ist kein Messergebnis, `--weiter` holt die Antwort nach.
        if (deps.signal.aborted) return
        deps.write(row)
      }
    }
  }
}
