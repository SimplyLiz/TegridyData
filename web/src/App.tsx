import { useCallback, useEffect, useState } from 'react'
import type { SessionView } from '../../src/shared/api.ts'
import { api, messageOf, setSessionLostHandler } from './api.ts'
import { Admin } from './components/admin/Admin.tsx'
import { Legal, legalPage } from './components/Legal.tsx'
import { Login } from './components/Login.tsx'
import { Notebooks } from './components/Notebooks.tsx'
import { useDrafts } from './hooks/useDrafts.ts'
import { usePath } from './hooks/usePath.ts'
import { appName } from './lib/app.ts'
import { PrivacyProvider, privacyNote } from './lib/privacy.ts'

type Session = 'prueft' | 'an' | 'aus' | 'abgelaufen' | 'fehler'

export function App() {
  const [session, setSession] = useState<Session>('prueft')
  const [user, setUser] = useState<SessionView['user']>(null)
  const [dataFlow, setDataFlow] = useState<SessionView['dataFlow']>(null)
  const [error, setError] = useState('')
  // Liegt über dem Login, damit eine abgelaufene Session die Entwürfe nicht mitnimmt.
  const drafts = useDrafts()
  // Die einzige Stelle, die den Pfad hält: Zwei Zustände liefen beim Zurückgehen auseinander.
  const [path, navigate] = usePath()
  const [beforeAdmin, setBeforeAdmin] = useState('/')
  const admin = /^\/admin\/?$/.test(path)

  useEffect(() => {
    if (!admin) return
    document.title = `Admin – ${appName}`
    return () => {
      document.title = appName
    }
  }, [admin])

  const enter = useCallback((view: SessionView) => {
    setUser(view.user)
    setDataFlow(view.dataFlow)
    setSession(view.loggedIn ? 'an' : 'aus')
  }, [])
  const check = useCallback(() => {
    setSession('prueft')
    api.session().then(enter, (reason) => {
      setError(messageOf(reason))
      setSession('fehler')
    })
  }, [enter])

  useEffect(() => {
    setSessionLostHandler(() => setSession('abgelaufen'))
    check()
  }, [check])

  // Ohne Sitzung erreichbar, auch mit Adresse direkt: vor allem anderen.
  const page = legalPage(path)
  if (page) return <Legal page={page} navigate={navigate} />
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
  if (session === 'an' && admin) return <Admin onLeave={() => navigate(beforeAdmin)} />
  if (session === 'an') {
    return (
      <PrivacyProvider value={dataFlow && privacyNote(dataFlow)}>
        <Notebooks
          user={user}
          drafts={drafts}
          path={path}
          navigate={navigate}
          onOpenAdmin={() => {
            setBeforeAdmin(path)
            navigate('/admin')
          }}
          onLoggedOut={() => {
            drafts.keepOnly([])
            // Das nächste Konto soll nicht nach einem fremden Notebook suchen.
            navigate('/', 'replace')
            setSession('aus')
          }}
        />
      </PrivacyProvider>
    )
  }
  return (
    <Login
      expired={session === 'abgelaufen'}
      hasDraft={drafts.any}
      onLoggedIn={enter}
      navigate={navigate}
    />
  )
}
