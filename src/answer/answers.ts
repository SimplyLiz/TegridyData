import { randomUUID } from 'node:crypto'
import { forAccount } from '../admin/account.ts'
import { AccountLimitError, BudgetError } from '../admin/budget.ts'
import { isExactQuote } from '../citations/verify.ts'
import { type KnowledgeState, knowledgeState } from '../claims/knowledge-state.ts'
import type { Embedder } from '../embeddings/embedder.ts'
import type { Log } from '../log.ts'
import { type SearchResult, search } from '../search/search.ts'
import type {
  AnswerSegment,
  AnswerStreamEvent,
  AnswerView,
  ChatView,
  CitationView,
} from '../shared/api.ts'
import type { Snapshot, Store, StoredPassage } from '../store/store.ts'
import { answerKnowledge, conflictContext, traceOf } from './knowledge.ts'
import type { AnswerEvent, AnswerModel, AnswerRequest, Turn } from './model.ts'

export const TOP_K = 10
const HISTORY = 10
const REWRITE_MS = 10_000

type RawCitation = Extract<AnswerEvent, { type: 'citation' }>
type StopReason = Extract<AnswerEvent, { type: 'stop' }>['reason']
interface RawSegment {
  text: string
  citations: RawCitation[]
}

const STOP_ERRORS: Record<StopReason, string | null> = {
  fertig: null,
  abgelehnt: 'Das Modell hat die Antwort abgelehnt.',
  abgeschnitten: 'Die Antwort wurde abgeschnitten, weil sie zu lang ist.',
}

export type Emit = (event: AnswerStreamEvent) => Promise<void>

/** Bricht das Warten ab, auch wenn die Gegenseite das Signal ignoriert. */
async function orAbort<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  let onAbort = () => {}
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([aborted, work])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

export class Answers {
  readonly #store: Store
  readonly #embedder: Embedder
  readonly #model: AnswerModel
  readonly #log: Log
  readonly #knowledge: boolean
  readonly #shutdown = new AbortController()
  readonly #running = new Set<Promise<void>>()

  constructor(deps: {
    store: Store
    embedder: Embedder
    model: AnswerModel
    log: Log
    /** Ist ein Modell zum Erschließen eingerichtet? Wie `KnowledgeView.available`. */
    knowledge?: boolean
  }) {
    this.#store = deps.store
    this.#embedder = deps.embedder
    this.#model = deps.model
    this.#log = deps.log
    this.#knowledge = deps.knowledge ?? false
  }

  /** Nach dem Serverstart: Was ein Absturz offen ließ, wird nie mehr fertig. */
  recover(): void {
    this.#store.closeHangingAnswers('Der Server wurde während der Antwort beendet.')
  }

  /** Bricht laufende Antworten ab und wartet, bis sie gespeichert sind. */
  async stop(): Promise<void> {
    this.#shutdown.abort()
    await Promise.allSettled(this.#running)
  }

  /** Antworten eines Chats samt Konflikten und der Angabe, ob sie überholt sind, im heutigen Stand. */
  list(chat: ChatView): AnswerView[] {
    return this.#withKnowledge(chat, this.#store.answers(chat.id))
  }

  #withKnowledge(chat: ChatView, answers: AnswerView[]): AnswerView[] {
    if (answers.length === 0) return answers
    const state = knowledgeState(this.#store, chat.notebookId)
    const traces = this.#store.claims.answerTraces({ chatId: chat.id })
    const versions = this.#store.answerVersions(chat.id)
    return answers.map((answer) => {
      const knowledge = answerKnowledge(state, answer, traces.get(answer.id), {
        versionIds: versions.get(answer.id) ?? [],
        available: this.#knowledge,
      })
      return knowledge ? { ...answer, knowledge } : answer
    })
  }

  /** Wartet, bis keine Frage mehr läuft, höchstens bis zum Abbruch. Für Arbeit im Hintergrund. */
  async quiet(signal: AbortSignal): Promise<void> {
    while (this.#running.size > 0 && !signal.aborted) {
      await orAbort(signal, Promise.allSettled(this.#running)).catch(() => {})
    }
  }

  /** Das letzte Ereignis ist `final`. `client` bricht ab, wenn niemand mehr zuhört. */
  ask(chat: ChatView, question: string, client: AbortSignal, emit: Emit): Promise<void> {
    const owner = this.#store.ownerOf(chat.notebookId)
    const work = forAccount(owner, () => this.#ask(chat, question, client, emit))
    this.#running.add(work)
    return work.finally(() => this.#running.delete(work))
  }

  async #ask(chat: ChatView, question: string, client: AbortSignal, emit: Emit): Promise<void> {
    const { notebookId } = chat
    this.#store.nameChatAfter(chat.id, question)
    const signal = AbortSignal.any([client, this.#shutdown.signal])
    const history = this.#store
      .answers(chat.id)
      .filter((a) => a.status === 'fertig')
      .slice(-HISTORY)
      .map((a) => ({ question: a.question, answer: a.segments.map((s) => s.text).join('\n\n') }))
    const searchQuestion = await this.#searchQuestion(question, history, signal)
    // Alles Weitere beruht auf diesem Stand, auch wenn sich das Notebook währenddessen ändert.
    // Zwischen hier und der Suche darf kein await stehen.
    const snapshot = this.#store.snapshot(notebookId, this.#embedder.model)
    const knowledge: KnowledgeState = knowledgeState(this.#store, notebookId)

    let found: SearchResult = { status: 'fehler', hits: [] }
    try {
      found = await orAbort(
        signal,
        search(
          {
            embedder: this.#embedder,
            keywords: (text) => this.#store.keywordHits(notebookId, text),
            textOf: (passage) => passageText(snapshot, passage),
            log: this.#log,
          },
          snapshot.passages,
          searchQuestion,
          TOP_K,
        ),
      )
    } catch {
      // Nur der Abbruch landet hier; er wird unten als Grund gespeichert.
    }

    const answer = this.#store.createAnswer(chat.id, {
      question,
      searchStatus: found.status,
      model: this.#model.name,
      revision: snapshot.revision,
      versionIds: snapshot.versionIds,
    })
    await emit({ type: 'start', answer })

    const finish = async (segments: AnswerSegment[], error: string | null) => {
      const trace = traceOf(knowledge, found.hits, segments)
      const stored = this.#store.finishAnswer(answer.id, segments, error, trace)
      const [final = stored] = this.#withKnowledge(chat, [stored])
      await emit({ type: 'final', answer: final })
    }
    if (signal.aborted) return finish([], this.#abortReason())
    if (found.status === 'fehler') {
      return finish([], 'Die Suche ist ausgefallen. Das heißt nicht, dass es keine Treffer gibt.')
    }
    if (found.status === 'leer') {
      return finish([], 'Es ist keine durchsuchbare Quelle ausgewählt.')
    }
    if (found.hits.length === 0) {
      return finish(
        [],
        'Nur die Stichwortsuche lief, und sie fand nichts. Das heißt nicht, dass es keine Treffer gibt.',
      )
    }

    const conflicts = conflictContext(knowledge, found.hits, snapshot.passages)
    const toPassage = (hit: StoredPassage) => ({
      title: hit.title,
      headings: hit.headings,
      text: passageText(snapshot, hit),
    })
    const request: AnswerRequest = {
      question,
      history,
      passages: found.hits.map(toPassage),
      ...(conflicts && {
        conflicts: { passages: conflicts.passages.map(toPassage), notes: conflicts.notes },
      }),
    }
    // In der Reihenfolge von `allPassages`.
    const hits = [...found.hits, ...(conflicts?.passages ?? [])].map((hit) => ({
      hit,
      text: passageText(snapshot, hit),
    }))
    const { segments: raw, error: streamError } = await this.#generate(request, signal, emit)

    this.#store.setAnswerStatus(answer.id, 'wird_geprueft')
    await emit({ type: 'status', status: 'wird_geprueft' })
    const segments = raw.map((segment) => this.#verify(answer.id, segment, snapshot, hits))

    let error = streamError
    if (error === null && segments.length === 0) error = 'Das Modell hat keine Antwort geliefert.'
    if (error === null && segments.some((s) => s.invalidCitation)) {
      error = 'Mindestens ein Zitat hat die Prüfung nicht bestanden und wird nicht angezeigt.'
    }
    await finish(segments, error)
  }

  /** Nur für die Suche. Scheitert das Umformulieren, wird mit der Frage selbst gesucht. */
  async #searchQuestion(question: string, history: Turn[], signal: AbortSignal): Promise<string> {
    if (history.length === 0 || !this.#model.searchQuestion || signal.aborted) return question
    const limited = AbortSignal.any([signal, AbortSignal.timeout(REWRITE_MS)])
    try {
      return await orAbort(limited, this.#model.searchQuestion(question, history, limited))
    } catch (cause) {
      if (!signal.aborted) this.#log('Folgefrage nicht umformuliert', cause)
      return question
    }
  }

  #abortReason(): string {
    return this.#shutdown.signal.aborted
      ? 'Der Server wurde während der Antwort beendet.'
      : 'Die Verbindung wurde während der Antwort getrennt.'
  }

  /** Liest den Strom bis `stop`. Bei jedem anderen Ende bleibt das bisher Gelieferte erhalten. */
  async #generate(
    request: Parameters<AnswerModel['answer']>[0],
    signal: AbortSignal,
    emit: Emit,
  ): Promise<{ segments: RawSegment[]; error: string | null }> {
    const segments: RawSegment[] = []
    let current: RawSegment = { text: '', citations: [] }
    const endSegment = () => {
      if (current.text !== '' || current.citations.length > 0) segments.push(current)
      current = { text: '', citations: [] }
    }

    let error: string | null = 'Die Antwort ist vorzeitig abgebrochen.'
    let events: AsyncIterator<AnswerEvent> | undefined
    try {
      events = this.#model.answer(request, signal)[Symbol.asyncIterator]()
      for (;;) {
        const next = await orAbort(signal, events.next())
        if (next.done) break
        const event = next.value
        if (event.type === 'text') {
          current.text += event.text
          await orAbort(signal, emit({ type: 'text', text: event.text }))
        } else if (event.type === 'citation') {
          current.citations.push(event)
        } else if (event.type === 'segment_end') {
          endSegment()
        } else {
          error = STOP_ERRORS[event.reason]
          break
        }
      }
    } catch (cause) {
      if (signal.aborted) {
        error = this.#abortReason()
      } else {
        this.#log(`Antwortmodell ${this.#model.name} gescheitert`, cause)
        error =
          cause instanceof AccountLimitError
            ? 'Das Kostenlimit deines Kontos ist erreicht.'
            : cause instanceof BudgetError
              ? 'Für Antworten von Claude ist kein ausreichender Betrag freigegeben.'
              : 'Das Antwortmodell ist ausgefallen.'
      }
    }
    // Nicht warten: Ein hängendes Modell beendet sich vielleicht nie.
    events?.return?.().catch(() => {})
    endSegment()
    return { segments, error }
  }

  /** Regel 2: Nur Zitate, die in Passage und Dokument exakt stimmen, kommen heraus. */
  #verify(
    answerId: string,
    segment: RawSegment,
    snapshot: Snapshot,
    hits: { hit: StoredPassage; text: string }[],
  ): AnswerSegment {
    const citations: CitationView[] = []
    for (const c of segment.citations) {
      const source = hits[c.passage]
      const hit = source?.hit
      const range = { start: (hit?.start ?? 0) + c.start, end: (hit?.start ?? 0) + c.end }
      const document = hit && snapshot.texts.get(hit.documentTextId)
      if (
        !hit ||
        document === undefined ||
        !isExactQuote(source.text, c, c.quoted) ||
        !isExactQuote(document, range, c.quoted)
      ) {
        this.#log(
          `Antwort ${answerId}: ungültiges Zitat (Passage ${hit?.id ?? c.passage}, ${c.start}–${c.end}, ${c.quoted.length} Zeichen)`,
        )
        continue
      }
      citations.push({
        id: randomUUID(),
        title: hit.title,
        kind: hit.kind,
        documentTextId: hit.documentTextId,
        ...range,
        quoted: c.quoted,
        page: this.#store.pageAt(hit.documentTextId, range.start) ?? hit.page,
      })
    }
    return {
      text: segment.text,
      citations,
      invalidCitation: citations.length < segment.citations.length,
    }
  }
}

function passageText(snapshot: Snapshot, passage: StoredPassage): string {
  return (snapshot.texts.get(passage.documentTextId) ?? '').slice(passage.start, passage.end)
}
