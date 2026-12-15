import { type FormEvent, useRef, useState } from 'react'
import type { AdminSessionView } from '../../../../src/shared/admin.ts'
import { adminApi } from '../../adminApi.ts'
import { messageOf } from '../../api.ts'
import { appName } from '../../lib/app.ts'

interface Props {
  reason: 'aus' | 'abgelaufen' | 'abgemeldet'
  onSession: (view: AdminSessionView) => void
}

export function AdminLogin({ reason, onSession }: Props) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const view = await adminApi.login(password)
      if (view.loggedIn || !view.enabled) return onSession(view)
      setError('Das Admin-Passwort stimmt nicht.')
    } catch (failure) {
      setError(messageOf(failure))
    }
    setBusy(false)
    input.current?.select()
  }

  return (
    <form className="admin-login" onSubmit={submit}>
      {reason === 'abgelaufen' && (
        <p className="notice" role="status">
          Die Admin-Sitzung ist abgelaufen. Bitte melde dich noch einmal an.
        </p>
      )}
      {reason === 'abgemeldet' && (
        <p className="notice" role="status">
          Du bist vom Admin-Bereich abgemeldet. Im Notebook bist du weiter angemeldet.
        </p>
      )}
      <div className="field">
        <label htmlFor="admin-password">Admin-Passwort</label>
        <p id="admin-password-hint" className="muted">
          Nicht das Passwort, mit dem du dich bei {appName} anmeldest.
        </p>
        <div className="field-row">
          <input
            ref={input}
            id="admin-password"
            type="password"
            autoComplete="current-password"
            // biome-ignore lint/a11y/noAutofocus: Einziges Feld der Ansicht.
            autoFocus
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={error !== null}
            aria-describedby={`admin-password-hint${error ? ' admin-login-error' : ''}`}
          />
          <button type="submit" className="button primary" aria-disabled={busy}>
            {busy ? 'Prüft …' : 'Anmelden'}
          </button>
        </div>
        {error && (
          <p id="admin-login-error" className="error-text" role="alert">
            {error}
          </p>
        )}
      </div>
    </form>
  )
}
