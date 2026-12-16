import { useState } from 'react'
import type { ClaimSnapshot, ConflictView, DecisionView } from '../../../../src/shared/knowledge.ts'
import { api, messageOf } from '../../api.ts'
import { proposedChoice } from '../../lib/knowledge.ts'
import { displayTitle } from '../../lib/title.ts'
import { ClaimFigure } from './ClaimFigure.tsx'
import { useKnowledgeContext } from './context.ts'
import { DecisionForm } from './DecisionForm.tsx'
import { DecisionNote } from './DecisionNote.tsx'
import { Excerpt } from './Excerpt.tsx'
import { PlaceLink } from './PlaceLink.tsx'

/** Frühere Entscheidung gegen das, was seither erschlossen wurde. Übertragen wird nichts von selbst. */
export function Review({ id }: { id: string }) {
  const { knowledge, show } = useKnowledgeContext()
  const decision = knowledge.view?.decisions.find((other) => other.id === id)
  if (!decision) {
    return (
      <p className="muted">
        {knowledge.view ? 'Diese Entscheidung gibt es nicht mehr.' : 'Wird geladen …'}
      </p>
    )
  }
  const { review } = decision
  if (!review) {
    return (
      <div className="knowledge-empty">
        <p className="lead">
          {decision.revoked
            ? 'Diese Entscheidung ist widerrufen oder durch eine neue ersetzt.'
            : 'An dieser Entscheidung ist nichts zu prüfen.'}
        </p>
        <button type="button" className="button" onClick={() => show({ kind: 'übersicht' })}>
          Alle Konflikte ansehen
        </button>
      </div>
    )
  }
  const replaced = review.cause === 'Aussage ersetzt'
  return (
    <>
      <div className="knowledge-title">
        <h3>Gilt deine Entscheidung noch?</h3>
        <p>
          {replaced
            ? 'Mindestens eine der Angaben, über die du entschieden hast, wurde neu erschlossen. Deine Entscheidung wurde nicht übernommen.'
            : 'Zu den beiden Angaben ist etwas hinzugekommen, das du beim Entscheiden noch nicht kanntest.'}
        </p>
      </div>
      <section className="knowledge-section">
        <h4>Bisherige Entscheidung</h4>
        <DecisionNote decision={decision} />
      </section>
      {review.candidates.length === 0 && (
        <section className="knowledge-section">
          <h4>Neu erschlossen</h4>
          <p>
            Zurzeit gibt es keinen offenen Konflikt, für den die Entscheidung gemeint sein könnte.
            Sie wirkt nicht mehr, bleibt hier aber nachlesbar.
          </p>
        </section>
      )}
      {review.candidates.map((candidate) => (
        <Candidate
          key={candidate.id}
          decision={decision}
          conflict={candidate}
          replaced={replaced}
        />
      ))}
    </>
  )
}

function Candidate(props: { decision: DecisionView; conflict: ConflictView; replaced: boolean }) {
  const { decision, conflict, replaced } = props
  const { knowledge, show, titleOf } = useKnowledgeContext()
  // Festgehalten ist nur der Titel der Quelle. Solange es die Aussage gibt, kennt sie ihre Fassung.
  const titleOfClaim = ({ id, title }: ClaimSnapshot) => {
    const claim = knowledge.view?.claims.find((other) => other.id === id)
    return claim ? titleOf(claim.place) : displayTitle(title)
  }
  const toConflict = () => show({ kind: 'konflikt', id: conflict.id })
  // Dieselbe Angabe steht links und rechts auf gleicher Höhe.
  const proposal = proposedChoice(decision, conflict)
  const [a, b] = conflict.claims
  const ordered = proposal?.kind === 'vorrang' && proposal.preferredId === b.id ? [b, a] : [a, b]
  return (
    <section className="knowledge-section">
      <h4>{replaced ? 'Bisherige und neu erschlossene Angaben' : 'Was hinzugekommen ist'}</h4>
      {replaced ? (
        <div className="compare">
          {decision.claims.map((before, index) => {
            const after = ordered[index]
            return (
              <div key={before.id} className="figures">
                <ClaimFigure claim={before} label="Bisher">
                  <blockquote className="original-quote">{before.quoted}</blockquote>
                  <p className="muted">{titleOfClaim(before)}</p>
                </ClaimFigure>
                {after && (
                  <ClaimFigure
                    claim={after}
                    label={after.id === before.id ? 'Unverändert' : 'Neu erschlossen'}
                  >
                    <blockquote className="original-quote">{after.place.quoted}</blockquote>
                    <PlaceLink place={after.place} />
                  </ClaimFigure>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <>
          {conflict.evidence.length === 0 && (
            <p className="muted">Eine Belegstelle dazu liegt nicht vor.</p>
          )}
          {conflict.evidence.map((place) => (
            <div key={`${place.documentTextId}-${place.start}`} className="resolution">
              <Excerpt place={place} />
              <PlaceLink place={place} />
            </div>
          ))}
        </>
      )}
      {replaced ? (
        <DecisionForm
          conflict={conflict}
          replaces={decision.id}
          proposal={proposal}
          reason={decision.reason ?? ''}
          submitLabel="Entscheidung erneut bestätigen"
          onDone={toConflict}
        />
      ) : (
        <Confirm decision={decision} conflict={conflict} onDone={toConflict} />
      )}
    </section>
  )
}

function Confirm(props: { decision: DecisionView; conflict: ConflictView; onDone: () => void }) {
  const { decision, conflict, onDone } = props
  const { knowledge } = useKnowledgeContext()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button
          type="button"
          className="button primary small"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError(null)
            try {
              await knowledge.change(() => api.confirmDecision(decision.id, conflict.relationIds))
              onDone()
            } catch (reason) {
              setError(messageOf(reason))
              setBusy(false)
            }
          }}
        >
          Entscheidung erneut bestätigen
        </button>
        <button type="button" className="button small" onClick={onDone}>
          Konflikt untersuchen
        </button>
      </div>
    </>
  )
}
