import { useState } from 'react'
import type { ClaimView, ConflictView } from '../../../../src/shared/knowledge.ts'
import { isOpen, missingForClarity, outranked } from '../../lib/knowledge.ts'
import { ClaimFigure } from './ClaimFigure.tsx'
import { StatusTag, topicOf } from './ConflictCard.tsx'
import { useKnowledgeContext } from './context.ts'
import { DecisionForm } from './DecisionForm.tsx'
import { DecisionNote } from './DecisionNote.tsx'
import { Excerpt } from './Excerpt.tsx'
import { PlaceLink } from './PlaceLink.tsx'

const outcomeOf = (conflict: ConflictView, claim: ClaimView) => {
  const lost = outranked(conflict)
  if (!lost) return undefined
  return lost.id === claim.id ? 'überholt' : 'vorrang'
}

export function Inspector({ id }: { id: string }) {
  const { knowledge, show } = useKnowledgeContext()
  const [overruling, setOverruling] = useState(false)
  const conflict = knowledge.view?.conflicts.find((other) => other.id === id)
  if (!conflict) {
    if (!knowledge.view) return <p className="muted">Der Konflikt wird geladen …</p>
    return (
      <div className="knowledge-empty">
        <p className="lead">Diesen Konflikt gibt es so nicht mehr.</p>
        <p>
          Eine der beiden Quellen wurde gelöscht, abgewählt oder durch eine neue Fassung ersetzt.
          Das heißt nicht, dass die Frage geklärt ist.
        </p>
        <button type="button" className="button" onClick={() => show({ kind: 'übersicht' })}>
          Alle Konflikte ansehen
        </button>
      </div>
    )
  }
  const decision = knowledge.view?.decisions.find((other) => other.id === conflict.decisionId)
  const open = isOpen(conflict)
  return (
    <>
      <div className="knowledge-title">
        <StatusTag conflict={conflict} />
        <h3>{topicOf(conflict)}</h3>
      </div>
      <div className="figures originals">
        {conflict.claims.map((claim) => (
          <ClaimFigure key={claim.id} claim={claim} outcome={outcomeOf(conflict, claim)}>
            <Excerpt place={claim.place} />
            <PlaceLink place={claim.place} />
          </ClaimFigure>
        ))}
      </div>

      {open && (
        <section className="knowledge-section">
          <h4>Was zur Klärung fehlt</h4>
          {missingForClarity(conflict).map((text) => (
            <p key={text}>{text}</p>
          ))}
        </section>
      )}

      <section className="knowledge-section">
        <h4>Auflösungsbeleg</h4>
        {conflict.evidence.length > 0 ? (
          conflict.evidence.map((place) => (
            <div key={`${place.documentTextId}-${place.start}`} className="resolution">
              <Excerpt place={place} />
              <PlaceLink place={place} />
            </div>
          ))
        ) : (
          <p className="muted">
            {conflict.status === 'aufgelöst'
              ? 'Der Konflikt gilt als aufgelöst, die Belegstelle dazu fehlt aber. Prüfe beide Originale, bevor du dich darauf verlässt.'
              : conflict.status === 'entschieden'
                ? 'Keine Textstelle löst den Konflikt auf. Es gilt deine Entscheidung.'
                : 'In den ausgewählten Quellen steht keine Stelle, die den Konflikt auflöst.'}
          </p>
        )}
      </section>

      <section className="knowledge-section">
        <h4>Deine Entscheidung</h4>
        {conflict.decisionId ? (
          decision ? (
            <DecisionNote decision={decision} />
          ) : (
            <p className="muted">Die Entscheidung konnte nicht geladen werden.</p>
          )
        ) : open || overruling ? (
          <>
            <p className="muted">
              Sie gilt nur für diese beiden Angaben und lässt sich jederzeit widerrufen.
            </p>
            <DecisionForm
              conflict={conflict}
              submitLabel="Entscheidung festhalten"
              onDone={() => setOverruling(false)}
            />
          </>
        ) : (
          <>
            <p className="muted">Nicht nötig, eine Textstelle löst den Konflikt auf.</p>
            <button type="button" className="button small" onClick={() => setOverruling(true)}>
              Trotzdem selbst entscheiden
            </button>
          </>
        )}
      </section>
    </>
  )
}
