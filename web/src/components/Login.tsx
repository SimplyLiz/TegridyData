import { type FormEvent, useState } from 'react'
import type { SessionView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import { appName } from '../lib/app.ts'
import { Icon } from './Icon.tsx'

interface Props {
  expired: boolean
  hasDraft: boolean
  onLoggedIn: (session: SessionView) => void
}

export function Login({ expired, hasDraft, onLoggedIn }: Props) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const session = await api.login(name, password)
      if (session.loggedIn) return onLoggedIn(session)
      setError('Name oder Passwort ist falsch.')
    } catch (reason) {
      setError(messageOf(reason))
    }
    setBusy(false)
  }

  return (
    <main className="login">
      <section className="login-intro">
        <p className="brand">
          <Icon name="thread" />
          {appName}
        </p>
        <h1>
          <span className="login-mark">Jede Antwort zeigt ihre Stelle im Original.</span>
        </h1>
        <p className="login-lede">
          Ein Notizbuch für Firmenwissen: Dokumente hochladen, Fragen stellen, jede Aussage mit
          einem Klick im Original prüfen. Widersprechen sich zwei Dokumente, sagt die App das, statt
          zu raten.
        </p>
        <ul className="login-points">
          <li>
            <strong>Geprüfte Zitate.</strong> Jedes Zitat wird Zeichen für Zeichen mit dem Original
            abgeglichen.
          </li>
          <li>
            <strong>Widersprüche offen.</strong> Zwei Preise für denselben Zeitraum bleiben zwei
            Preise, bis ein Dokument es klärt.
          </li>
          <li>
            <strong>Nur Dokumente sind Quellen.</strong> Was das Modell schreibt, wird nie selbst
            zum Wissen.
          </li>
        </ul>
      </section>
      <Specimen />
      <form className="login-form" onSubmit={submit}>
        <h2>Anmelden</h2>
        {expired && (
          <p className="notice">
            Die Sitzung ist abgelaufen.{hasDraft && ' Dein Entwurf im Fragefeld ist noch da.'}
          </p>
        )}
        <label htmlFor="name">Name</label>
        <input
          id="name"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: Erstes Feld einer Seite, die nur der Anmeldung dient.
          autoFocus
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? 'login-error' : undefined}
        />
        <label htmlFor="password">Passwort</label>
        <div className="login-row">
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={error !== null}
            aria-describedby={error ? 'login-error' : undefined}
          />
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? 'Prüft …' : 'Anmelden'}
          </button>
        </div>
        {error && (
          <p id="login-error" className="error-text" role="alert">
            {error}
          </p>
        )}
      </form>
    </main>
  )
}

/** Schaubild mit echten Sätzen aus den Novara-Testdokumenten, nur zur Ansicht. */
function Specimen() {
  return (
    <figure className="specimen" aria-label="Beispiel: eine Antwort mit Beleg und Widerspruch">
      <div className="specimen-chat" aria-hidden="true">
        <p className="specimen-question">Was kostet der Standardtarif 2027 im Monat?</p>
        <p className="specimen-answer">
          Nicht eindeutig: Zwei Vorstandsbeschlüsse nennen für denselben Zeitraum{' '}
          <span className="specimen-cite">54 €</span> und{' '}
          <span className="specimen-cite is-active">62 €</span>.
        </p>
      </div>
      <div className="specimen-thread" aria-hidden="true" />
      <div className="specimen-paper" aria-hidden="true">
        <p className="specimen-source">04 · Vorstandsbeschluss BR-042</p>
        <p className="specimen-original">
          … vom 1. Januar 2027 bis einschließlich 31. Dezember 2027{' '}
          <mark>beträgt der monatliche Standardpreis 62 Euro netto pro Organisation.</mark>
        </p>
        <p className="specimen-conflict">
          Widerspricht BR-041: 54 Euro, gleiche Autorität, gleicher Zeitraum.
        </p>
      </div>
      <figcaption>Echte Sätze aus den Testdokumenten der erfundenen Firma Novara.</figcaption>
    </figure>
  )
}
