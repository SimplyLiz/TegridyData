import type { ReactNode } from 'react'
import type { ClaimSnapshot, ClaimView } from '../../../../src/shared/knowledge.ts'
import { formatValue } from '../../lib/knowledge.ts'

type Described = Pick<ClaimSnapshot, 'value' | 'unit' | 'basis' | 'scope' | 'period'>

/** Wert mit allem, was über seine Vergleichbarkeit entscheidet. Fehlt eine Angabe, steht das da. */
export function ClaimFigure(props: {
  claim: Described & Partial<Pick<ClaimView, 'active' | 'supported' | 'modality'>>
  outcome?: 'vorrang' | 'überholt' | undefined
  label?: string
  children?: ReactNode
}) {
  const { claim, outcome, label, children } = props
  const value = formatValue(claim)
  return (
    <div className="figure" data-outcome={outcome}>
      {label && <p className="figure-label">{label}</p>}
      <p className="figure-value" data-long={value.length > 14 || undefined}>
        {outcome === 'überholt' ? (
          <s>
            <span className="sr-only">Überholt: </span>
            {value}
          </s>
        ) : (
          value
        )}
      </p>
      <p className="figure-basis">{claim.basis ?? <Missing>Bezugsgröße nicht genannt</Missing>}</p>
      <ClaimFacts claim={claim} />
      <ClaimNotes claim={claim} />
      {children}
    </div>
  )
}

export function ClaimFacts({ claim }: { claim: Pick<Described, 'scope' | 'period'> }) {
  return (
    <dl className="facts">
      <div>
        <dt>Zeitraum</dt>
        <dd>{claim.period ?? <Missing>nicht genannt</Missing>}</dd>
      </div>
      <div>
        <dt>Gilt für</dt>
        <dd>{claim.scope ?? <Missing>nicht genannt</Missing>}</dd>
      </div>
    </dl>
  )
}

const modalities: Partial<Record<ClaimView['modality'], string>> = {
  vorgeschlagen: 'Nur vorgeschlagen',
  abgelehnt: 'Ausdrücklich abgelehnt',
  hypothetisch: 'Nur angenommen',
}

/** Einschränkungen, die den Wert betreffen und nicht den Konflikt. */
export function ClaimNotes({
  claim,
}: {
  claim: Partial<Pick<ClaimView, 'active' | 'supported' | 'modality'>>
}) {
  const notes = [
    claim.modality && modalities[claim.modality],
    claim.supported === 'nein' && 'Der Beleg trägt die Aussage nicht',
    claim.supported === 'ungeprüft' && 'Ob der Beleg die Aussage trägt, ist ungeprüft',
    claim.active === false && 'Fassung ist abgewählt',
  ].filter(Boolean)
  if (notes.length === 0) return null
  return <p className="claim-note">{notes.join('. ')}</p>
}

function Missing({ children }: { children: ReactNode }) {
  return <span className="missing">{children}</span>
}
