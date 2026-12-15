import { type KeyboardEvent, useLayoutEffect, useRef } from 'react'
import { Icon } from './Icon.tsx'

interface Props {
  draft: string
  setDraft: (text: string) => void
  busy: boolean
  error: string | null
  selected: number
  onAsk: (question: string) => void
}

export function Composer({ draft, setDraft, busy, error, selected, onAsk }: Props) {
  const field = useRef<HTMLTextAreaElement>(null)
  const question = draft.trim()

  // biome-ignore lint/correctness/useExhaustiveDependencies: Die Höhe folgt dem Inhalt.
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [draft])

  const submit = () => {
    if (question && !busy) onAsk(question)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {error && (
        <p className="error-text" role="alert">
          {error} Die Frage steht noch im Feld.
        </p>
      )}
      <div className="composer-field">
        <label htmlFor="question" className="sr-only">
          Frage an die ausgewählten Quellen
        </label>
        <textarea
          id="question"
          ref={field}
          rows={1}
          placeholder="Frage an die Quellen"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          aria-describedby="question-scope"
        />
        <button type="submit" className="send" disabled={!question || busy} aria-label="Fragen">
          <Icon name="up" />
        </button>
      </div>
      <p id="question-scope" className="muted">
        {selected === 0
          ? 'Keine durchsuchbare Quelle ausgewählt'
          : selected === 1
            ? '1 Quelle ausgewählt'
            : `${selected} Quellen ausgewählt`}
      </p>
    </form>
  )
}
