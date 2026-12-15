import { useCallback, useEffect, useState } from 'react'
import { api, messageOf, setSessionLostHandler } from './api.ts'
import { Admin } from './components/admin/Admin.tsx'
import { Login } from './components/Login.tsx'
import { Workspace } from './components/Workspace.tsx'
import { useDraft } from './hooks/useDraft.ts'
import { usePath } from './hooks/usePath.ts'

type Session = 'prueft' | 'an' | 'aus' | 'abgelaufen' | 'fehler'

export function App() {
  const [session, setSession] = useState<Session>('prueft')
  const [error, setError] = useState('')
  // Liegt über dem Login, damit eine abgelaufene Session den Entwurf nicht mitnimmt.
  const [draft, setDraft] = useDraft()

  const [path, navigate] = usePath()
  const admin = /^\/admin\/?$/.test(path)

  useEffect(() => {
    document.title = admin ? 'Admin · Everlast' : 'Everlast'
  }, [admin])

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
  if (session === 'an' && admin) return <Admin onLeave={() => navigate('/')} />
  if (session === 'an') {
    return (
      <Workspace
        draft={draft}
        setDraft={setDraft}
        onOpenAdmin={() => navigate('/admin')}
        onLoggedOut={() => {
          setDraft('')
          setSession('aus')
        }}
      />
    )
  }
  return (
    <Login
      expired={session === 'abgelaufen'}
      hasDraft={draft.trim() !== ''}
      onLoggedIn={() => setSession('an')}
    />
  )
}
