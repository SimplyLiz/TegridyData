import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminSessionView } from '../../../../src/shared/admin.ts'
import { adminApi, setAdminLostHandler } from '../../adminApi.ts'
import { messageOf } from '../../api.ts'
import { Icon } from '../Icon.tsx'
import { PathLink } from '../PathLink.tsx'
import { AdminLogin } from './AdminLogin.tsx'
import { ApiKeys } from './ApiKeys.tsx'
import { Usage } from './Usage.tsx'

type State = 'prueft' | 'fehler' | 'abgeschaltet' | 'aus' | 'abgelaufen' | 'abgemeldet' | 'an'

const stateOf = (view: AdminSessionView): State =>
  !view.enabled ? 'abgeschaltet' : view.loggedIn ? 'an' : 'aus'

export function Admin({ onLeave }: { onLeave: () => void }) {
  const [state, setState] = useState<State>('prueft')
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const check = useCallback(() => {
    setState('prueft')
    setError(null)
    adminApi.session().then(
      (view) => setState(stateOf(view)),
      (reason) => {
        setError(messageOf(reason))
        setState('fehler')
      },
    )
  }, [])

  useEffect(() => {
    setAdminLostHandler(() => setState('abgelaufen'))
    check()
    return () => setAdminLostHandler(() => {})
  }, [check])

  // Das Anmeldeformular holt sich den Fokus selbst.
  useEffect(() => {
    if (state === 'an' || state === 'abgeschaltet') heading.current?.focus()
  }, [state])

  const logout = async () => {
    setError(null)
    try {
      await adminApi.logout()
      setState('abgemeldet')
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  return (
    <div className="admin">
      <header className="admin-top">
        <PathLink href="/" className="admin-back" onOpen={onLeave}>
          <Icon name="left" />
          Zurück zum Notebook
        </PathLink>
        {state === 'an' && (
          <button type="button" className="button quiet" onClick={logout}>
            Admin abmelden
          </button>
        )}
      </header>
      <main className="admin-main" aria-busy={state === 'prueft'}>
        <h1 ref={heading} tabIndex={-1}>
          Admin
        </h1>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {state === 'fehler' && (
          <button type="button" className="button" onClick={check}>
            Erneut verbinden
          </button>
        )}
        {state === 'abgeschaltet' && (
          <div className="notice admin-off">
            <p>
              Der Admin-Bereich ist ausgeschaltet. Auf dem Server fehlt{' '}
              <code>EVERLAST_ADMIN_PASSWORD_HASH</code>.
            </p>
            <p>
              <code>pnpm passwort</code> erzeugt den Hash. Trag ihn in die Umgebung des Servers ein
              und starte den Server neu.
            </p>
            <button type="button" className="button" onClick={check}>
              Erneut prüfen
            </button>
          </div>
        )}
        {(state === 'aus' || state === 'abgelaufen' || state === 'abgemeldet') && (
          <AdminLogin reason={state} onSession={(view) => setState(stateOf(view))} />
        )}
        {state === 'an' && (
          <>
            <ApiKeys />
            <Usage />
          </>
        )}
      </main>
    </div>
  )
}
