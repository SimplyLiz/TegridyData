import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnswerView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import { inProgress } from '../lib/answer.ts'

const pollMs = 1500
const maxPolls = 40

export interface LiveAnswer {
  question: string
  /** null, solange der Server sucht. Er legt die Antwort erst danach an. */
  answer: AnswerView | null
  text: string
}

export interface AnswersState {
  answers: AnswerView[] | null
  live: LiveAnswer | null
  /** Antwort, deren Strom abgerissen ist. Gezeigt wird der gespeicherte Stand. */
  brokenId: string | null
  loadError: string | null
  /** Die Frage kam gar nicht erst an. */
  askError: string | null
  /** Eine gespeicherte Antwort kommt seit Längerem nicht voran. */
  stalled: boolean
  reload: () => Promise<void>
  ask: (question: string, onRejected: () => void) => Promise<AnswerView | null>
}

interface ChatState {
  answers: AnswerView[] | null
  live: LiveAnswer | null
  brokenId: string | null
  loadError: string | null
  askError: string | null
  polls: number
}

const untouched: ChatState = {
  answers: null,
  live: null,
  brokenId: null,
  loadError: null,
  askError: null,
  polls: 0,
}

/**
 * Antworten aller Chats eines Notebooks, gezeigt wird `chatId`. Ein laufender Strom liest auch
 * weiter, wenn sein Chat oder das Notebook (`active`) gerade nicht zu sehen ist: Der Server bricht
 * eine Antwort ab, sobald niemand mehr zuhört. `onProgress` meldet, dass der Server einen Chat
 * benannt oder nach oben geholt haben kann.
 */
export function useAnswers(
  chatId: string | null,
  active: boolean,
  onProgress: () => void,
): AnswersState & { running: ReadonlySet<string> } {
  const [byChat, setByChat] = useState<Readonly<Record<string, ChatState>>>({})
  const busy = useRef(new Set<string>())
  const finals = useRef(0)

  const patch = useCallback(
    (id: string, change: Partial<ChatState> | ((state: ChatState) => Partial<ChatState>)) =>
      setByChat((all) => {
        const state = all[id] ?? untouched
        const next = typeof change === 'function' ? change(state) : change
        return { ...all, [id]: { ...state, ...next } }
      }),
    [],
  )

  const load = useCallback(
    async (id: string) => {
      try {
        let saved: AnswerView[]
        let before: number
        // Wurde währenddessen eine Antwort fertig, kennt diese Liste sie erst halb.
        do {
          before = finals.current
          saved = await api.answers(id)
        } while (before !== finals.current)
        const ids = new Set(saved.map((answer) => answer.id))
        patch(id, ({ answers }) => ({
          // Nur hier bekannte Antworten behalten, sonst verschwände ein abgerissener Text.
          answers: [...saved, ...(answers ?? []).filter((answer) => !ids.has(answer.id))],
          loadError: null,
        }))
      } catch (reason) {
        patch(id, { loadError: messageOf(reason) })
      }
    },
    [patch],
  )

  const reloadChat = useCallback(
    async (id: string) => {
      patch(id, { polls: 0 })
      await load(id)
    },
    [load, patch],
  )

  useEffect(() => {
    if (active && chatId) void reloadChat(chatId)
  }, [active, chatId, reloadChat])

  const shown = (chatId && byChat[chatId]) || untouched
  const { answers, live, polls } = shown
  const waiting = active && !live && (answers ?? []).some((answer) => inProgress(answer.status))
  useEffect(() => {
    if (!waiting || !chatId || polls >= maxPolls) return
    const timer = setTimeout(() => {
      void load(chatId).then(() => patch(chatId, (state) => ({ polls: state.polls + 1 })))
    }, pollMs)
    return () => clearTimeout(timer)
  }, [waiting, chatId, polls, load, patch])

  const ask = useCallback<AnswersState['ask']>(
    async (question, onRejected) => {
      if (!chatId || busy.current.has(chatId)) return null
      busy.current.add(chatId)
      patch(chatId, {
        askError: null,
        brokenId: null,
        live: { question, answer: null, text: '' },
      })
      let started: AnswerView | null = null
      let text = ''
      let result: AnswerView | null = null
      const keep = (answer: AnswerView) =>
        patch(chatId, (state) => ({
          answers: [...(state.answers ?? []).filter((other) => other.id !== answer.id), answer],
        }))
      try {
        await api.ask(chatId, question, (event) => {
          if (event.type === 'start') {
            started = event.answer
            onProgress()
          } else if (event.type === 'text') {
            text += event.text
          } else if (event.type === 'status') {
            if (started) started = { ...started, status: event.status }
          } else {
            result = event.answer
            finals.current++
            keep(event.answer)
            return
          }
          patch(chatId, { live: { question, answer: started, text } })
        })
      } catch (reason) {
        const partial = started as AnswerView | null
        if (partial) {
          patch(chatId, { brokenId: partial.id })
          keep({
            ...partial,
            segments: text ? [{ text, citations: [], invalidCitation: false }] : [],
            status: 'unvollstaendig',
            error: messageOf(reason),
          })
          await reloadChat(chatId)
        } else {
          patch(chatId, { askError: messageOf(reason) })
          onRejected()
          // Vielleicht hat der Server sie doch noch angelegt.
          void load(chatId)
        }
        // Vielleicht gibt es den Chat nicht mehr.
        onProgress()
      } finally {
        busy.current.delete(chatId)
        patch(chatId, { live: null })
      }
      return result
    },
    [chatId, load, patch, reloadChat, onProgress],
  )

  const reload = useCallback(async () => {
    if (chatId) await reloadChat(chatId)
  }, [chatId, reloadChat])

  return {
    answers,
    live,
    brokenId: shown.brokenId,
    loadError: shown.loadError,
    askError: shown.askError,
    stalled: waiting && polls >= maxPolls,
    running: new Set(Object.keys(byChat).filter((id) => byChat[id]?.live)),
    reload,
    ask,
  }
}
