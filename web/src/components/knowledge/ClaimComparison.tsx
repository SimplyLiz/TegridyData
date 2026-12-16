import type { ClaimView, ConflictView } from '../../../../src/shared/knowledge.ts'
import {
  claimKey,
  contextOf,
  figureOf,
  isCompact,
  orderedClaims,
  outranked,
  sharedFact,
} from '../../lib/knowledge.ts'
import { Icon } from '../Icon.tsx'
import { ClaimNotes, Missing } from './ClaimFigure.tsx'
import { PlaceLink } from './PlaceLink.tsx'

type Outcome = 'vorrang' | 'eingeschränkt' | 'überholt' | 'teilweise'

function outcomeOf(conflict: ConflictView, claim: ClaimView): Outcome | undefined {
  const lost = outranked(conflict)
  if (!lost) return undefined
  // Vor der einen Aussage kann sie Vorrang haben und trotzdem gegen eine dritte verlieren.
  if (lost.id !== claim.id)
    return claim.state === 'kein Widerspruch bekannt' ? 'vorrang' : 'eingeschränkt'
  return lost.state === 'teilweise überholt' ? 'teilweise' : 'überholt'
}

const outcomeText = (outcome: Outcome, { state }: ClaimView) =>
  ({
    vorrang: 'Maßgeblich',
    eingeschränkt: `Vorrang, aber selbst ${state}`,
    überholt: 'Überholt',
    teilweise: 'Teilweise überholt',
  })[outcome]

/** Beide Aussagen nebeneinander. Ohne Vorrang sehen sie genau gleich aus. */
export function ClaimComparison({ conflict }: { conflict: ConflictView }) {
  const claims = orderedClaims(conflict)
  const [a, b] = claims
  return (
    <div className="versus" data-compact={isCompact(conflict) || undefined}>
      {claims.map((claim) => (
        <Side
          key={claim.id}
          conflict={conflict}
          claim={claim}
          // Vergleicht der Konflikt verschieden benannte Merkmale, gehört der Name an den Wert.
          named={a.subject !== b.subject || a.attribute !== b.attribute}
          basisExpected={isCompact(conflict) || Boolean(a.basis || b.basis)}
        />
      ))}
    </div>
  )
}

function Side(props: {
  conflict: ConflictView
  claim: ClaimView
  named: boolean
  basisExpected: boolean
}) {
  const { conflict, claim, named, basisExpected } = props
  const outcome = outcomeOf(conflict, claim)
  const { main } = figureOf(claim)
  const context = contextOf(claim)
  const facts = (
    [
      ['Gilt für', 'scope'],
      ['Zeitraum', 'period'],
    ] as const
  ).filter(([, fact]) => sharedFact(conflict, fact).kind === 'verschieden')
  return (
    <div className="side" data-outcome={outcome}>
      {outcome && (
        // Beim überholten Wert sagt es der Text am Wert selbst.
        <p className="side-outcome" aria-hidden={outcome === 'überholt' || undefined}>
          {outcome === 'vorrang' && <Icon name="check" />}
          {outcomeText(outcome, claim)}
        </p>
      )}
      {named && (
        <p className="side-topic">
          {claim.subject}, {claim.attribute}
        </p>
      )}
      <p className="side-value">
        {outcome === 'überholt' ? (
          <s>
            <span className="sr-only">Überholt: </span>
            {main}
          </s>
        ) : (
          main
        )}
      </p>
      {(context || basisExpected) && (
        <p className="side-context">{context ?? <Missing>Bezugsgröße nicht genannt</Missing>}</p>
      )}
      {claim.negated && !/\b(kein|nicht|ohne)/i.test(claim.value) && (
        <p className="side-context">Das Original verneint diese Angabe.</p>
      )}
      {facts.length > 0 && (
        <dl className="facts">
          {facts.map(([label, fact]) => (
            <div key={fact}>
              <dt>{label}</dt>
              <dd>{claim[fact] ?? <Missing>nicht genannt</Missing>}</dd>
            </div>
          ))}
        </dl>
      )}
      <ClaimNotes claim={claim} />
      <PlaceLink place={claim.place} card={claimKey(claim)} />
    </div>
  )
}
