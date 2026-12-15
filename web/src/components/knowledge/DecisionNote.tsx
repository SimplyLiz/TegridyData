import { useState } from 'react'
import type { DecisionView } from '../../../../src/shared/knowledge.ts'
import { api, messageOf } from '../../api.ts'
import { formatDateTime } from '../../lib/format.ts'
import { formatValue } from '../../lib/knowledge.ts'
import { useKnowledgeContext } from './context.ts'

export function decisionText({ kind, claims: [a, b] }: DecisionView): string {
  return kind === 'vorrang'
    ? `${formatValue(a)} hat Vorrang vor ${formatValue(b)}`
    : `${formatValue(a)} und ${formatValue(b)} widersprechen sich nicht`
}

/** Getroffene Entscheidung mit Begründung. Widerrufen fragt nach, weil der Konflikt wieder offen ist. */
export function DecisionNote({ decision }: { decision: DecisionView }) {
  const { knowledge } = useKnowledgeContext()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const revoke = async () => {
    setBusy(true)
    setError(null)
    try {
      await knowledge.change(() => api.revokeDecision(decision.id))
    } catch (reason) {
      setError(messageOf(reason))
    }
    setBusy(false)
    setAsking(false)
  }

  return (
    <div className="decision-note" data-revoked={decision.revoked}>
      <p className="decision-text">{decisionText(decision)}</p>
      <p className="muted">
        Entschieden am {formatDateTime(decision.createdAt)}
        {decision.revoked && ', inzwischen widerrufen'}
      </p>
      {decision.reason ? (
        <p className="decision-reason">{decision.reason}</p>
      ) : (
        <p className="muted">Ohne Begründung.</p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {!decision.revoked && (
        <div className="row-actions">
          {asking ? (
            <>
              <button
                type="button"
                className="button small danger"
                disabled={busy}
                onClick={() => void revoke()}
              >
                Entscheidung widerrufen
              </button>
              <button type="button" className="button small" onClick={() => setAsking(false)}>
                Behalten
              </button>
            </>
          ) : (
            <button type="button" className="button small" onClick={() => setAsking(true)}>
              Widerrufen
            </button>
          )}
        </div>
      )}
    </div>
  )
}
