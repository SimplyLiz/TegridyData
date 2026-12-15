import { useEffect, useRef } from 'react'
import type { AnswerView, NotebookView } from '../../../src/shared/api.ts'
import type { AnswersState } from '../hooks/useAnswers.ts'
import { supportedKinds } from '../lib/fileKinds.ts'
import { searchableSelected } from '../lib/format.ts'
import { Answer } from './Answer.tsx'
import { Composer } from './Composer.tsx'
import { FilePicker } from './FilePicker.tsx'
import { privacyNote } from './Sources.tsx'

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
}

export function Chat(props: Props) {
  const { notebook, state, draft, setDraft, onAsk, onOpenCitation, onShowSources } = props
  const { answers, live } = state
  const scroller = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const selected = searchableSelected(notebook)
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

  const liveId = live?.answer?.id
  const shown = (answers ?? []).filter((answer) => answer.id !== liveId)
  const empty = answers !== null && shown.length === 0 && !live

  return (
    <section className="chat" aria-labelledby="chat-title">
      <h2 id="chat-title" className="sr-only">
        Fragen und Antworten
      </h2>
      <div
        className="pane-scroll"
        ref={scroller}
        onScroll={(event) => {
          const element = event.currentTarget
          following.current = Math.abs(element.scrollTop - latestTop(element)) < 80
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
                  Gesucht wird in {selected === 1 ? 'einer Quelle' : `${selected} Quellen`}. Welche
                  das sind, legst du mit den Häkchen fest.
                </p>
              )}
            </div>
          )}
          {shown.map((answer) => (
            <Answer
              key={answer.id}
              answer={answer}
              outdated={answer.revision < notebook.revision}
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
                  <p className="answer-text">{live.text}</p>
                </div>
              )}
            </article>
          )}
        </div>
      </div>
      <Composer
        draft={draft}
        setDraft={setDraft}
        busy={asking}
        error={state.askError}
        selected={selected}
        onAsk={onAsk}
      />
    </section>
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
