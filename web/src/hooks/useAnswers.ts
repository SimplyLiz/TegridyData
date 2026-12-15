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

/**
 * Antworten eines Notebooks. Ein laufender Strom liest auch weiter, wenn das Notebook gerade nicht
 * zu sehen ist (`active`): Der Server bricht eine Antwort ab, sobald niemand mehr zuhört.
 */
export function useAnswers(notebookId: string, active: boolean): AnswersState {
  const [answers, setAnswers] = useState<AnswerView[] | null>(null)
  const [live, setLive] = useState<LiveAnswer | null>(null)
  const [brokenId, setBrokenId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [askError, setAskError] = useState<string | null>(null)
  const [polls, setPolls] = useState(0)
  const busy = useRef(false)
  const finals = useRef(0)

  const load = useCallback(async () => {
    try {
      let saved: AnswerView[]
      let before: number
      // Wurde währenddessen eine Antwort fertig, kennt diese Liste sie erst halb.
      do {
        before = finals.current
        saved = await api.answers(notebookId)
      } while (before !== finals.current)
      setAnswers((current) => {
        const ids = new Set(saved.map((answer) => answer.id))
        // Nur hier bekannte Antworten behalten, sonst verschwände ein abgerissener Text.
        return [...saved, ...(current ?? []).filter((answer) => !ids.has(answer.id))]
      })
      setLoadError(null)
    } catch (reason) {
      setLoadError(messageOf(reason))
    }
  }, [notebookId])

  const reload = useCallback(async () => {
    setPolls(0)
    await load()
  }, [load])

  useEffect(() => {
    if (active) void reload()
  }, [active, reload])

  const waiting = active && !live && (answers ?? []).some((answer) => inProgress(answer.status))
  useEffect(() => {
    if (!waiting || polls >= maxPolls) return
    const timer = setTimeout(() => {
      void load().then(() => setPolls((n) => n + 1))
    }, pollMs)
    return () => clearTimeout(timer)
  }, [waiting, polls, load])

  const ask = useCallback<AnswersState['ask']>(
    async (question, onRejected) => {
      if (busy.current) return null
      busy.current = true
      setAskError(null)
      setBrokenId(null)
      setLive({ question, answer: null, text: '' })
      let started: AnswerView | null = null
      let text = ''
      let result: AnswerView | null = null
      const keep = (answer: AnswerView) =>
        setAnswers((current) => [
          ...(current ?? []).filter((other) => other.id !== answer.id),
          answer,
        ])
      try {
        await api.ask(notebookId, question, (event) => {
          if (event.type === 'start') {
            started = event.answer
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
          setLive({ question, answer: started, text })
        })
      } catch (reason) {
        const partial = started as AnswerView | null
        if (partial) {
          setBrokenId(partial.id)
          keep({
            ...partial,
            segments: text ? [{ text, citations: [], invalidCitation: false }] : [],
            status: 'unvollstaendig',
            error: messageOf(reason),
          })
          await reload()
        } else {
          setAskError(messageOf(reason))
          onRejected()
          // Vielleicht hat der Server sie doch noch angelegt.
          void load()
        }
      } finally {
        busy.current = false
        setLive(null)
      }
      return result
    },
    [notebookId, load, reload],
  )

  return {
    answers,
    live,
    brokenId,
    loadError,
    askError,
    stalled: waiting && polls >= maxPolls,
    reload,
    ask,
  }
}
