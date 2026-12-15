import { useId, useState } from 'react'
import type { ConflictView } from '../../../../src/shared/knowledge.ts'
import { api, messageOf } from '../../api.ts'
import { type Choice, decisionRequest, formatValue } from '../../lib/knowledge.ts'
import { displayTitle } from '../../lib/title.ts'
import { useKnowledgeContext } from './context.ts'

interface Props {
  conflict: ConflictView
  /** Frühere Entscheidung, die hiermit erneut bestätigt und dabei ersetzt wird. */
  replaces?: string
  proposal?: Choice | null
  reason?: string
  submitLabel: string
  onDone: () => void
}

export function DecisionForm(props: Props) {
  const { conflict, replaces, submitLabel, onDone } = props
  const { knowledge, notebookId } = useKnowledgeContext()
  const [choice, setChoice] = useState<Choice | null>(props.proposal ?? null)
  const [reason, setReason] = useState(props.reason ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = useId()

  const submit = async () => {
    if (!choice || busy) return
    setBusy(true)
    setError(null)
    try {
      const request = decisionRequest(conflict, choice, reason, replaces)
      await knowledge.change(() => api.decide(notebookId, request))
      onDone()
    } catch (reason) {
      setError(messageOf(reason))
      setBusy(false)
    }
  }

  return (
    <form
      className="decision-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <fieldset>
        <legend>Was gilt?</legend>
        {conflict.claims.map((claim) => (
          <label key={claim.id}>
            <input
              type="radio"
              name={name}
              checked={choice?.kind === 'vorrang' && choice.preferredId === claim.id}
              onChange={() => setChoice({ kind: 'vorrang', preferredId: claim.id })}
            />
            <span>
              <strong>{formatValue(claim)}</strong> hat Vorrang
              <span className="muted"> {displayTitle(claim.place.title)}</span>
            </span>
          </label>
        ))}
        <label>
          <input
            type="radio"
            name={name}
            checked={choice?.kind === 'verworfen'}
            onChange={() => setChoice({ kind: 'verworfen' })}
          />
          <span>
            Kein Widerspruch
            <span className="muted"> Beide Angaben gelten nebeneinander.</span>
          </span>
        </label>
      </fieldset>
      <label className="reason">
        Begründung
        <textarea
          rows={2}
          value={reason}
          placeholder="Woran machst du das fest? Freiwillig, hilft beim späteren Prüfen."
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {error && (
        <p className="error-text" role="alert">
          {error} Deine Eingaben stehen noch da.
        </p>
      )}
      <div className="row-actions">
        <button type="submit" className="button primary small" disabled={!choice || busy}>
          {busy ? 'Wird gespeichert …' : submitLabel}
        </button>
      </div>
    </form>
  )
}
