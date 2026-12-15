import { useState } from 'react'
import type { VersionSuggestion } from '../../../src/shared/api.ts'

const reasons: Record<VersionSuggestion['reason'], string> = {
  name: 'Der Name ist fast gleich.',
  inhalt: 'Der Inhalt ist zum großen Teil gleich.',
}

interface Props {
  reason: VersionSuggestion['reason']
  /** Quelle, zu der die neue Fassung gehören könnte. */
  title: string
  onDecide: (accept: boolean) => Promise<void>
}

export function Suggestion({ reason, title, onDecide }: Props) {
  const [busy, setBusy] = useState(false)
  const decide = async (accept: boolean) => {
    if (busy) return
    setBusy(true)
    await onDecide(accept)
    setBusy(false)
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: Ein fieldset wäre hier ein Formular ohne Felder.
    <div className="suggestion" role="group" aria-label="Vorschlag: neue Fassung">
      <p>
        Sieht nach einer neuen Fassung von „{title}“ aus. {reasons[reason]}
      </p>
      <p className="muted">
        Beim Übernehmen wird die ältere Fassung abgewählt. Sie bleibt erhalten.
      </p>
      {/* aria-disabled statt disabled, sonst verliert die Schaltfläche den Fokus. */}
      <div className="row-actions">
        <button
          type="button"
          className="button small"
          aria-disabled={busy}
          onClick={() => void decide(true)}
        >
          Als neue Fassung übernehmen
        </button>
        <button
          type="button"
          className="button small"
          aria-disabled={busy}
          onClick={() => void decide(false)}
        >
          Eigene Quelle behalten
        </button>
      </div>
    </div>
  )
}
