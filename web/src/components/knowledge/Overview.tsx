import { useState } from 'react'
import type { ClaimView, ConflictView } from '../../../../src/shared/knowledge.ts'
import { formatValue, isOpen } from '../../lib/knowledge.ts'
import { ClaimNotes } from './ClaimFigure.tsx'
import { Comparison, StatusTag, topicOf } from './ConflictCard.tsx'
import { CoverageNote } from './Coverage.tsx'
import { useKnowledgeContext } from './context.ts'
import { DecisionNote, decisionText } from './DecisionNote.tsx'
import { PlaceLink } from './PlaceLink.tsx'

export function Overview() {
  const { knowledge, show } = useKnowledgeContext()
  const [tab, setTab] = useState<'konflikte' | 'angaben'>('konflikte')
  const conflicts = knowledge.view?.conflicts ?? []
  const claims = knowledge.view?.claims ?? []
  const decisions = knowledge.view?.decisions ?? []
  const reviews = decisions.filter((decision) => decision.review)
  const current = new Set(conflicts.map((conflict) => conflict.decisionId))
  const past = decisions.filter((decision) => !decision.review && !current.has(decision.id))
  const open = conflicts.filter(isOpen)
  const settled = conflicts.filter((conflict) => !isOpen(conflict))
  return (
    <>
      {claims.length > 0 && (
        <div className="switch">
          <button
            type="button"
            aria-pressed={tab === 'konflikte'}
            onClick={() => setTab('konflikte')}
          >
            Konflikte
          </button>
          <button type="button" aria-pressed={tab === 'angaben'} onClick={() => setTab('angaben')}>
            Alle Angaben <span className="count">{claims.length}</span>
          </button>
        </div>
      )}
      <CoverageNote conflicts={open.length} />
      {tab === 'angaben' && claims.length > 0 ? (
        <Claims claims={claims} />
      ) : (
        <>
          {reviews.length > 0 && (
            <section className="knowledge-section">
              <h3>Entscheidungen zu prüfen</h3>
              <ul className="rows">
                {reviews.map((decision) => (
                  <li key={decision.id}>
                    <div>
                      <p>
                        <strong>{decisionText(decision)}</strong>
                      </p>
                      <p className="muted">
                        {decision.review?.cause === 'Aussage ersetzt'
                          ? 'Eine der Angaben wurde neu erschlossen.'
                          : 'Seit der Entscheidung ist etwas hinzugekommen.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="button small"
                      onClick={() => show({ kind: 'entscheidung', id: decision.id })}
                    >
                      Entscheidung prüfen
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <ConflictRows title="Offen" conflicts={open} />
          <ConflictRows title="Geklärt" conflicts={settled} />
          {past.length > 0 && (
            <details className="past">
              <summary>Frühere Entscheidungen ({past.length})</summary>
              {past.map((decision) => (
                <DecisionNote key={decision.id} decision={decision} />
              ))}
            </details>
          )}
        </>
      )}
    </>
  )
}

function ConflictRows({ title, conflicts }: { title: string; conflicts: ConflictView[] }) {
  const { show } = useKnowledgeContext()
  if (conflicts.length === 0) return null
  return (
    <section className="knowledge-section">
      <h3>
        {title} <span className="count">{conflicts.length}</span>
      </h3>
      <ul className="rows">
        {conflicts.map((conflict) => (
          <li key={conflict.id}>
            <div>
              <p className="row-topic">{topicOf(conflict)}</p>
              <p className="row-values">
                <Comparison conflict={conflict} />
              </p>
              <p className="muted">{conflict.claims[0].period ?? 'Zeitraum nicht genannt'}</p>
              <StatusTag conflict={conflict} />
            </div>
            <button
              type="button"
              className="button small"
              onClick={() => show({ kind: 'konflikt', id: conflict.id })}
            >
              {isOpen(conflict) ? 'Konflikt untersuchen' : 'Ansehen'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Zustand einer Aussage. „Noch nicht abgeglichen“ steht bewusst anders da als „kein Widerspruch“. */
const states: Record<ClaimView['state'], string> = {
  'noch nicht abgeglichen': 'Noch nicht abgeglichen',
  'kein Widerspruch bekannt': 'Kein Widerspruch bekannt',
  umstritten: 'Umstritten',
  'zu klären': 'Zu klären',
  'teilweise überholt': 'Teilweise überholt',
  überholt: 'Überholt',
}

/** Alles Erschlossene nach Gegenstand: So steht ein Sonderpreis neben dem Standardpreis. */
function Claims({ claims }: { claims: ClaimView[] }) {
  const groups = Map.groupBy(claims, (claim) => claim.subject)
  return [...groups].map(([subject, group]) => (
    <section key={subject} className="knowledge-section">
      <h3>{subject}</h3>
      <ul className="rows claims">
        {group
          .toSorted((a, b) => a.attribute.localeCompare(b.attribute, 'de'))
          .map((claim) => (
            <li key={claim.id} data-inactive={!claim.active}>
              <div>
                <p className="claim-head">
                  <span>{claim.attribute}</span>
                  <strong>
                    {claim.state === 'überholt' ? <s>{formatValue(claim)}</s> : formatValue(claim)}
                  </strong>
                  {claim.basis && <span className="muted">{claim.basis}</span>}
                </p>
                <p className="muted">
                  {claim.period ?? 'Zeitraum nicht genannt'}
                  {claim.scope ? `, gilt für: ${claim.scope}` : ', Geltungsbereich nicht genannt'}
                </p>
                <ClaimNotes claim={claim} />
                <PlaceLink place={claim.place} />
              </div>
              <span className="claim-state" data-state={claim.state}>
                {states[claim.state]}
              </span>
            </li>
          ))}
      </ul>
    </section>
  ))
}
