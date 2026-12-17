import { useState } from 'react'
import type { ConflictView } from '../../../../src/shared/knowledge.ts'
import {
  conflictTitle,
  formatValue,
  isOpen,
  missingForClarity,
  outranked,
} from '../../lib/knowledge.ts'
import { Icon } from '../Icon.tsx'
import { ClaimFigure } from './ClaimFigure.tsx'
import { useKnowledgeContext } from './context.ts'
import { PlaceLink } from './PlaceLink.tsx'

export const topicOf = ({ claims: [a] }: ConflictView) => `${a.subject}, ${a.attribute}`

export function StatusTag({ conflict, text }: { conflict: ConflictView; text?: string }) {
  return (
    <span className="status-tag" data-status={conflict.status}>
      <Icon name={isOpen(conflict) ? 'conflict' : 'check'} />
      {text ?? conflictTitle(conflict)}
    </span>
  )
}

/** Offener Konflikt in einer Antwort, mit beiden Werten. */
export function ConflictCard({ conflict }: { conflict: ConflictView }) {
  const { show } = useKnowledgeContext()
  return (
    <section className="conflict" aria-label={`Konflikt: ${topicOf(conflict)}`}>
      <header>
        <StatusTag conflict={conflict} />
        <h4>{topicOf(conflict)}</h4>
      </header>
      <div className="figures">
        {conflict.claims.map((claim) => (
          <ClaimFigure key={claim.id} claim={claim}>
            <PlaceLink place={claim.place} />
          </ClaimFigure>
        ))}
      </div>
      <div className="unclear">
        <div>
          <h5>Was zur Klärung fehlt</h5>
          {missingForClarity(conflict).map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
        <button
          type="button"
          className="button small"
          onClick={() => show({ kind: 'konflikt', id: conflict.id })}
        >
          Konflikt untersuchen
        </button>
      </div>
    </section>
  )
}

/** Geklärte Konflikte einer Antwort. Mehrere stehen hinter einer Zeile, damit die Antwort vorn bleibt. */
export function SettledConflicts({ conflicts }: { conflicts: ConflictView[] }) {
  const [shown, setShown] = useState(false)
  const lines = conflicts.map((conflict) => (
    <SettledConflict key={conflict.id} conflict={conflict} />
  ))
  if (conflicts.length < 2) return lines
  const resolved = conflicts.every(({ status }) => status === 'aufgelöst')
  return (
    <div className="settled">
      <button
        type="button"
        className="settled-toggle"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        <Icon name="check" />
        {conflicts.length} Konflikte {resolved ? 'aufgelöst' : 'geklärt'}
        <Icon name="down" />
      </button>
      {shown && lines}
    </div>
  )
}

function SettledConflict({ conflict }: { conflict: ConflictView }) {
  const { show } = useKnowledgeContext()
  const [evidence] = conflict.evidence
  return (
    <section className="conflict-line" aria-label={`Konflikt: ${topicOf(conflict)}`}>
      <StatusTag conflict={conflict} />
      <p>
        {topicOf(conflict)}: <Comparison conflict={conflict} />
      </p>
      <div className="conflict-line-actions">
        {evidence && conflict.status === 'aufgelöst' && <PlaceLink place={evidence} />}
        <button
          type="button"
          className="link"
          onClick={() => show({ kind: 'konflikt', id: conflict.id })}
        >
          Ansehen
        </button>
      </div>
    </section>
  )
}

/** Beide Werte in einer Zeile, der überholte durchgestrichen. */
export function Comparison({ conflict }: { conflict: ConflictView }) {
  const [a, b] = conflict.claims
  const lost = outranked(conflict)
  if (!lost)
    return (
      <span className="comparison">
        <strong>{formatValue(a)}</strong> {conflict.status === 'entschieden' ? 'und' : 'gegen'}{' '}
        <strong>{formatValue(b)}</strong>
      </span>
    )
  const won = lost.id === a.id ? b : a
  return (
    <span className="comparison">
      <s>
        <span className="sr-only">Überholt: </span>
        {formatValue(lost)}
      </s>{' '}
      <strong>{formatValue(won)}</strong>
    </span>
  )
}
