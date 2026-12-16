import { useState } from 'react'
import type { ConflictView, DecisionView } from '../../../../src/shared/knowledge.ts'
import {
  conflictTitle,
  evidenceGroups,
  isOpen,
  missingForClarity,
  resolutionText,
  sharedFact,
} from '../../lib/knowledge.ts'
import { ClaimComparison } from './ClaimComparison.tsx'
import { Missing } from './ClaimFigure.tsx'
import { StatusTag } from './ConflictCard.tsx'
import { useKnowledgeContext } from './context.ts'
import { DecisionForm } from './DecisionForm.tsx'
import { DecisionNote } from './DecisionNote.tsx'
import { EvidenceList } from './EvidenceList.tsx'
import { plainQuote } from './Excerpt.tsx'

/** Das Ergebnis zuerst, die Belege darunter, der Wortlaut auf Wunsch. */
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
    <div className="investigation">
      <InvestigationHead conflict={conflict} />
      <ClaimComparison conflict={conflict} />
      <Summary conflict={conflict} decision={decision} />

      <section className="knowledge-section">
        <h4>Belege</h4>
        <EvidenceList conflict={conflict} />
      </section>

      {!conflict.decisionId && (
        <section className="knowledge-section">
          <h4>Deine Entscheidung</h4>
          {open || overruling ? (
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
              <p className="muted">Nicht nötig, der Konflikt ist schon aufgelöst.</p>
              <button type="button" className="button small" onClick={() => setOverruling(true)}>
                Trotzdem selbst entscheiden
              </button>
            </>
          )}
        </section>
      )}
    </div>
  )
}

function InvestigationHead({ conflict }: { conflict: ConflictView }) {
  const [{ subject, attribute }] = conflict.claims
  return (
    <header className="investigation-head">
      {isOpen(conflict) ? (
        <p className="investigation-status">
          <StatusTag
            conflict={conflict}
            text={conflict.status === 'offen' ? 'Offen' : 'Zu klären'}
          />
          <span className="muted">{conflictTitle(conflict)}</span>
        </p>
      ) : (
        <StatusTag conflict={conflict} />
      )}
      <h3>
        {subject.charAt(0).toUpperCase() + subject.slice(1)}
        <span className="investigation-attribute">
          <span className="sr-only">, </span>
          {attribute}
        </span>
      </h3>
      <dl>
        <SharedFact conflict={conflict} label="Gilt für" fact="scope" />
        <SharedFact conflict={conflict} label="Zeitraum" fact="period" />
      </dl>
    </header>
  )
}

function SharedFact(props: { conflict: ConflictView; label: string; fact: 'scope' | 'period' }) {
  const shared = sharedFact(props.conflict, props.fact)
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>
        {shared.kind === 'gleich' ? (
          shared.text
        ) : (
          <Missing>
            {shared.kind === 'fehlt' ? 'nicht genannt' : 'je nach Aussage verschieden'}
          </Missing>
        )}
      </dd>
    </div>
  )
}

/** Warum es so steht. Alles hier stammt aus der gespeicherten Relation, ihrem Beleg oder vom Nutzer. */
function Summary(props: { conflict: ConflictView; decision: DecisionView | undefined }) {
  const { conflict, decision } = props
  const { titleOf } = useKnowledgeContext()
  if (isOpen(conflict))
    return (
      <section className="summary" data-tone="offen">
        <h4>Warum der Konflikt offen ist</h4>
        <p>In den ausgewählten Quellen steht keine Stelle, die den Konflikt auflöst.</p>
        {missingForClarity(conflict).map((text) => (
          <p key={text}>{text}</p>
        ))}
      </section>
    )
  if (conflict.decisionId)
    return (
      <section className="summary" data-tone="entschieden">
        <h4>Deine Entscheidung</h4>
        <p>Keine Textstelle löst den Konflikt auf. Es gilt deine Entscheidung.</p>
        {decision ? (
          <DecisionNote decision={decision} />
        ) : (
          <p className="muted">Die Entscheidung konnte nicht geladen werden.</p>
        )}
      </section>
    )
  const proof = evidenceGroups(conflict).find(({ role }) => role === 'auflösung')?.passages[0]
  return (
    <section className="summary" data-tone="aufgelöst">
      <h4>Warum der Konflikt aufgelöst ist</h4>
      <p className="summary-result">{resolutionText(conflict, titleOf)}</p>
      {proof ? (
        <figure>
          <blockquote>„{plainQuote(proof.place)}“</blockquote>
          <figcaption>
            {titleOf(proof.place)}
            {proof.place.page !== null && `, Seite ${proof.place.page}`}
          </figcaption>
        </figure>
      ) : (
        <p>
          Die Belegstelle dazu fehlt aber. Prüfe beide Originale, bevor du dich darauf verlässt.
        </p>
      )}
    </section>
  )
}
