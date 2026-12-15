import { useCallback, useEffect, useState } from 'react'
import { api, messageOf, setSessionLostHandler } from './api.ts'
import { Login } from './components/Login.tsx'
import { Notebooks } from './components/Notebooks.tsx'
import { useDrafts } from './hooks/useDrafts.ts'

type Session = 'prueft' | 'an' | 'aus' | 'abgelaufen' | 'fehler'

export function App() {
  const [session, setSession] = useState<Session>('prueft')
  const [error, setError] = useState('')
  // Liegt über dem Login, damit eine abgelaufene Session die Entwürfe nicht mitnimmt.
  const drafts = useDrafts()

  const check = useCallback(() => {
    setSession('prueft')
    api.session().then(
      (view) => setSession(view.loggedIn ? 'an' : 'aus'),
      (reason) => {
        setError(messageOf(reason))
        setSession('fehler')
      },
    )
  }, [])

  useEffect(() => {
    setSessionLostHandler(() => setSession('abgelaufen'))
    check()
  }, [check])

  if (session === 'prueft') return <main className="boot" aria-busy="true" />
  if (session === 'fehler') {
    return (
      <main className="boot">
        <p role="alert">{error}</p>
        <button type="button" className="button" onClick={check}>
          Erneut verbinden
        </button>
      </main>
    )
  }
  if (session === 'an') {
    return (
      <Notebooks
        drafts={drafts}
        onLoggedOut={() => {
          drafts.keepOnly([])
          setSession('aus')
        }}
      />
    )
  }
  return (
    <Login
      expired={session === 'abgelaufen'}
      hasDraft={drafts.any}
      onLoggedIn={() => setSession('an')}
    />
  )
}
