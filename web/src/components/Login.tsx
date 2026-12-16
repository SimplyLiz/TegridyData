import { type FormEvent, useState } from 'react'
import { api, messageOf } from '../api.ts'
import { appName } from '../lib/app.ts'
import { Icon } from './Icon.tsx'

interface Props {
  expired: boolean
  hasDraft: boolean
  onLoggedIn: () => void
}

export function Login({ expired, hasDraft, onLoggedIn }: Props) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const session = await api.login(password)
      if (session.loggedIn) return onLoggedIn()
      setError('Das Passwort stimmt nicht.')
    } catch (reason) {
      setError(messageOf(reason))
    }
    setBusy(false)
  }

  return (
    <main className="login">
      <form onSubmit={submit}>
        <p className="brand">
          <Icon name="thread" />
          {appName}
        </p>
        <h1>
          <span className="login-mark">Jede Antwort zeigt ihre Stelle im Original.</span>
        </h1>
        {expired && (
          <p className="notice">
            Die Sitzung ist abgelaufen.{hasDraft && ' Dein Entwurf im Fragefeld ist noch da.'}
          </p>
        )}
        <label htmlFor="password">Passwort</label>
        <div className="login-row">
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            // biome-ignore lint/a11y/noAutofocus: Einziges Feld der Seite.
            autoFocus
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
