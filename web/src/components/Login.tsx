import { type FormEvent, useEffect, useState } from 'react'
import type { SessionView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import type { Navigate } from '../hooks/usePath.ts'
import { appName } from '../lib/app.ts'
import { Icon } from './Icon.tsx'
import { LandingWave } from './LandingWave.tsx'
import { LegalLinks } from './Legal.tsx'

interface Props {
  expired: boolean
  hasDraft: boolean
  onLoggedIn: (session: SessionView) => void
  navigate: Navigate
}

export function Login({ expired, hasDraft, onLoggedIn, navigate }: Props) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)

  // Dunkler Seitenhintergrund nur, solange die Anmeldung steht. Per Klasse statt
  // `body:has(.login)`: Safari wertet `:has()` nach dem Wechsel in die App nicht neu aus,
  // der Body blieb dunkel und schien durch Kopfzeile und Seitenleiste.
  useEffect(() => {
    document.body.classList.add('is-landing')
    return () => document.body.classList.remove('is-landing')
  }, [])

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
      <LandingWave />
      <p className="brand login-brand">
        <Icon name="thread" />
        {appName}
      </p>
      <section className="login-intro">
        <p className="login-eyebrow">Demo-Umgebung</p>
        <h1>
          Jede Antwort zeigt ihre Stelle im <span className="login-glow">Original.</span>
        </h1>
        <p className="login-lede">
          Ein Notizbuch für Firmenwissen: Jede Aussage lässt sich mit einem Klick im Original
          prüfen, und Widersprüche zwischen Dokumenten bleiben sichtbar.
        </p>
      </section>
      <ul className="login-points">
        <li>
          <span className="login-tile">
            <Icon name="quoteCheck" />
          </span>
          <strong>Geprüfte Zitate</strong>
          <span>Zeichen für Zeichen mit dem Original abgeglichen.</span>
        </li>
        <li>
          <span className="login-tile">
            <Icon name="conflict" />
          </span>
          <strong>Widersprüche offen</strong>
          <span>Zwei Preise bleiben zwei, bis ein Dokument es klärt.</span>
        </li>
        <li>
          <span className="login-tile">
            <Icon name="document" />
          </span>
          <strong>Nur aus Dokumenten</strong>
          <span>Was das Modell schreibt, wird nie selbst Wissen.</span>
        </li>
      </ul>
      <form className="login-form" onSubmit={submit}>
        <p className="brand login-form-brand">
          <Icon name="thread" />
          {appName}
        </p>
        <h2>Anmelden</h2>
        <p className="login-hint">Mit Name und Passwort deines Demo-Zugangs.</p>
        {expired && (
          <p className="notice">
            Die Sitzung ist abgelaufen.{hasDraft && ' Dein Entwurf im Fragefeld ist noch da.'}
          </p>
        )}
        <label htmlFor="name">Name</label>
        <div className="login-field">
          <Icon name="user" />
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
        </div>
        <label htmlFor="password">Passwort</label>
        <div className="login-field">
          <Icon name="lock" />
          <input
            id="password"
            type={shown ? 'text' : 'password'}
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={error !== null}
            aria-describedby={error ? 'login-error' : undefined}
          />
          <button
            type="button"
            className="login-reveal"
            aria-label="Passwort anzeigen"
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
          >
            <Icon name={shown ? 'eyeOff' : 'eye'} />
          </button>
        </div>
        {error && (
          <p id="login-error" className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="button primary login-submit" disabled={busy}>
          {busy ? 'Prüft …' : 'Anmelden'}
          <Icon name="arrowRight" />
        </button>
        <LegalLinks className="login-legal" navigate={navigate} />
      </form>
      <div className="login-stage">
        <Specimen />
      </div>
    </main>
  )
}

/** Schaubild mit echten Sätzen aus den Novara-Testdokumenten, nur zur Ansicht. */
function Specimen() {
  return (
    <figure className="specimen" aria-label="Beispiel: eine Antwort mit Beleg und Widerspruch">
      <div className="specimen-bar" aria-hidden="true">
        <span className="specimen-dots" />
        <span>Notizbuch Novara</span>
      </div>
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
