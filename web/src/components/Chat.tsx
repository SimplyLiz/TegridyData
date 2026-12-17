import { useEffect, useRef, useState } from 'react'
import type { AnswerView, NotebookView } from '../../../src/shared/api.ts'
import type { AnswersState } from '../hooks/useAnswers.ts'
import { supportedKinds } from '../lib/fileKinds.ts'
import { searchScope } from '../lib/format.ts'
import { usePrivacyNote } from '../lib/privacy.ts'
import { scrollWithin } from '../lib/scroll.ts'
import { Answer, answerElementId } from './Answer.tsx'
import { Composer } from './Composer.tsx'
import { FilePicker } from './FilePicker.tsx'
import { Icon } from './Icon.tsx'
import { Markdown } from './Markdown.tsx'

interface Props {
  notebook: NotebookView
  state: AnswersState
  draft: string
  setDraft: (text: string) => void
  onAsk: (question: string) => void
  onOpenCitation: (answer: AnswerView, number: number) => void
  onShowSources: () => void
  onAddFiles: (files: File[]) => void
  active: { answerId: string; number: number } | null
  /** Antwort, zu der ein Verweis von außerhalb geführt hat. */
  targetId: string | null
  onTargetShown: () => void
  visible: boolean
}

export function Chat(props: Props) {
  const { notebook, state, draft, setDraft, onAsk, onOpenCitation, onShowSources } = props
  const { answers, live } = state
  const privacyNote = usePrivacyNote()
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const [above, setAbove] = useState(false)
  const scope = searchScope(notebook)
  const selected = scope.sources
  const asking = live !== null

  const toLatest = () => {
    const element = scroller.current
    if (element) element.scrollTop = latestTop(element)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: Eine neue Frage kommt immer ins Bild, ihr Ende nur beim Mitlaufen.
  useEffect(() => {
    if (asking || following.current) toLatest()
  }, [asking, answers === null])
  // biome-ignore lint/correctness/useExhaustiveDependencies: Mitlaufen nur, wenn der Nutzer nicht weggescrollt hat.
  useEffect(() => {
    if (following.current) toLatest()
  }, [live?.text, answers])

  // Verborgen hat der Verlauf keine Höhe, deshalb wird das Mitlaufen beim Zurückkommen nachgeholt.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur das Wiedererscheinen zählt.
  useEffect(() => {
    if (props.visible && following.current) toLatest()
  }, [props.visible])
  const { targetId, onTargetShown } = props
  useEffect(() => {
    if (!targetId || answers === null) return
    const target = document.getElementById(answerElementId(targetId))
    if (!target) return
    following.current = false
    scrollWithin(target, 'start')
    target.focus({ preventScroll: true })
    onTargetShown()
  }, [targetId, answers, onTargetShown])

  const liveId = live?.answer?.id
  const shown = (answers ?? []).filter((answer) => answer.id !== liveId)
  const empty = answers !== null && shown.length === 0 && !live

  return (
    <>
      <div
        className="pane-scroll"
        ref={scroller}
        tabIndex={-1}
        onScroll={(event) => {
          const element = event.currentTarget
          const distance = latestTop(element) - element.scrollTop
          following.current = Math.abs(distance) < 80
          // Wer in der letzten Antwort weiterliest, ist schon dort.
          setAbove(distance > 240)
        }}
      >
        <div className="thread">
          {state.loadError && (
            <div className="notice notice-error" role="alert">
              <p>Bisherige Antworten konnten nicht geladen werden. {state.loadError}</p>
              <button type="button" className="button small" onClick={() => void state.reload()}>
                Erneut laden
              </button>
            </div>
          )}
          {empty && !state.loadError && notebook.sources.length === 0 && (
            <div className="chat-empty">
              <p className="lead">Lade Unterlagen hoch und stell Fragen dazu.</p>
              <p>
                Jede Antwort verweist auf die Stelle im Original. Ein Klick darauf öffnet das
                Dokument und markiert sie.
              </p>
              <FilePicker multiple className="button primary" onFiles={props.onAddFiles}>
                Dateien auswählen
              </FilePicker>
              <p className="muted">{supportedKinds}, auch mehrere auf einmal</p>
              <p className="muted only-narrow">{privacyNote}</p>
            </div>
          )}
          {empty && !state.loadError && notebook.sources.length > 0 && (
            <div className="chat-empty">
              <p className="lead">
                {selected === 0
                  ? 'Sobald eine Quelle durchsuchbar und ausgewählt ist, kannst du fragen.'
                  : 'Was willst du aus den Unterlagen wissen?'}
              </p>
              {selected > 0 && (
                <p>
                  Durchsucht wird nur, was in den Quellen angehakt ist. Widersprechen sich zwei
                  Quellen, stehen beide Angaben in der Antwort.
                </p>
              )}
            </div>
          )}
          {shown.map((answer) => (
            <Answer
              key={answer.id}
              answer={answer}
              outdated={
                answer.knowledge?.outdated ??
                (answer.revision < notebook.revision ? 'bestand' : 'nein')
              }
              broken={answer.id === state.brokenId}
              stalled={state.stalled}
              busy={asking}
              activeNumber={props.active?.answerId === answer.id ? props.active.number : null}
              onOpen={(number) => onOpenCitation(answer, number)}
              onAskAgain={() => onAsk(answer.question)}
              onReload={() => void state.reload()}
              onShowSources={onShowSources}
            />
          ))}
          {live && (
            <article className="answer">
              <h3>{live.question}</h3>
              <p className="answer-status" data-busy="true">
                {live.answer?.status === 'wird_geprueft'
                  ? 'Belege werden geprüft'
                  : live.text
                    ? 'Antwort wird erzeugt'
                    : 'Quellen werden durchsucht'}
              </p>
              {!live.text && <div className="searching" aria-hidden="true" />}
              {live.text && (
                <div className="provisional">
                  <p className="provisional-label">Vorläufig, noch ungeprüft</p>
                  <Markdown className="answer-text" live parts={[{ text: live.text }]} />
                </div>
              )}
            </article>
          )}
        </div>
      </div>
      {above && (
        <div className="to-latest">
          <button
            type="button"
            className="button small"
            onClick={() => {
              // Die Schaltfläche verschwindet gleich, der Fokus bleibt im Verlauf.
              scroller.current?.focus({ preventScroll: true })
              toLatest()
            }}
          >
            <Icon name="down" />
            Zur letzten Frage
          </button>
        </div>
      )}
      <Composer
        draft={draft}
        setDraft={setDraft}
        busy={asking}
        error={state.askError}
        scope={scope}
        onShowSources={onShowSources}
        onAsk={onAsk}
      />
    </>
  )
}

/** Ganz unten, aber nie so weit, dass die letzte Frage oben aus dem Bild rutscht. */
function latestTop(scroller: HTMLElement): number {
  const end = scroller.scrollHeight - scroller.clientHeight
  const last = [...scroller.querySelectorAll('.answer')].at(-1)
  if (!last) return end
  const offset = last.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  return Math.max(0, Math.min(end, scroller.scrollTop + offset - 16))
}
