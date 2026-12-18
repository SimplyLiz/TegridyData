import { useCallback, useEffect, useState } from 'react'
import type { SessionView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import type { Drafts } from '../hooks/useDrafts.ts'
import { useNotebooks } from '../hooks/useNotebooks.ts'
import type { Navigate } from '../hooks/usePath.ts'
import { appName } from '../lib/app.ts'
import { notebookIdOf, notebookPath, resolveNotebook } from '../lib/route.ts'
import { Icon } from './Icon.tsx'
import { ItemMenu } from './ItemMenu.tsx'
import { LegalLinks } from './Legal.tsx'
import { PathLink } from './PathLink.tsx'
import { Room } from './Room.tsx'

interface Props {
  user: SessionView['user']
  drafts: Drafts
  path: string
  navigate: Navigate
  onOpenAdmin: () => void
  onLoggedOut: () => void
}

export function Notebooks({ user, drafts, path, navigate, onOpenAdmin, onLoggedOut }: Props) {
  const { notebooks, error, refresh, create, rename, remove } = useNotebooks()
  // Notebook, das statt eines unbekannten geöffnet wurde.
  const [fallback, setFallback] = useState<string | null>(null)
  const [news, setNews] = useState('')
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const { current, missing } = resolveNotebook(path, notebooks ?? [])
  const currentId = current?.id
  const name = current?.name
  const { keepOnly } = drafts

  useEffect(() => {
    if (!currentId || notebookIdOf(path) === currentId) return
    if (missing) setFallback(currentId)
    navigate(notebookPath(currentId), 'replace')
  }, [currentId, path, missing, navigate])

  useEffect(() => {
    document.title = name ? `${name} – ${appName}` : appName
    return () => {
      document.title = appName
    }
  }, [name])

  useEffect(() => {
    if (notebooks) keepOnly(notebooks.map((notebook) => notebook.id))
  }, [notebooks, keepOnly])

  const onGone = useCallback(() => void refresh(), [refresh])

  const show = (id: string, label: string) => {
    setFallback(null)
    setNews(`Notebook ${label} ist geöffnet.`)
    navigate(notebookPath(id))
  }

  const logout = async () => {
    try {
      await api.logout()
      onLoggedOut()
    } catch (reason) {
      setLogoutError(messageOf(reason))
    }
  }

  if (!notebooks || !current) {
    const message = error ?? (notebooks ? 'Es gibt kein Notebook.' : null)
    return (
      <main className="boot" aria-busy={!message}>
        {message && (
          <>
            <p role="alert">{message}</p>
            <button type="button" className="button" onClick={() => void refresh()}>
              Erneut laden
            </button>
          </>
        )}
      </main>
    )
  }

  return (
    <div className="shell">
      <header className="topbar">
        <p className="brand">
          <Icon name="thread" />
          {appName}
        </p>
        <ItemMenu
          heading
          kind="Notebook"
          items={notebooks.map(({ id, name }) => ({ id, name, href: notebookPath(id) }))}
          current={current}
          onOpened={() => void refresh()}
          listLabel="Notebooks"
          deleteWarning="Alle Quellen und Antworten darin werden mitgelöscht."
          keepLast="Das letzte Notebook lässt sich nicht löschen."
          onShow={(notebook) => show(notebook.id, notebook.name)}
          onCreate={async (label) => {
            const created = await create(label)
            show(created.id, created.name)
          }}
          onRename={async (label) => {
            await rename(current.id, label)
            setNews(`Das Notebook heißt jetzt ${label}.`)
          }}
          onDelete={async () => {
            const [next] = await remove(current.id)
            setFallback(null)
            if (!next) return
            setNews(`${current.name} ist gelöscht. Notebook ${next.name} ist geöffnet.`)
            navigate(notebookPath(next.id), 'replace')
          }}
        />
        {logoutError && (
          <p className="error-text" role="alert">
            {logoutError}
          </p>
        )}
        {user?.admin && (
          <PathLink href="/admin" className="topbar-link" onOpen={onOpenAdmin}>
            Admin
          </PathLink>
        )}
        {user && <span className="topbar-user">{user.name}</span>}
        <button type="button" className="topbar-link" onClick={logout}>
          Abmelden
        </button>
        <LegalLinks className="topbar-legal" navigate={navigate} />
      </header>
      {fallback === current.id && (
        <div className="shell-note" role="alert">
          <p>Das gesuchte Notebook gibt es nicht oder nicht mehr. Geöffnet ist „{current.name}“.</p>
          <button type="button" className="link" onClick={() => setFallback(null)}>
            Ausblenden
          </button>
        </div>
      )}
      {notebooks.map((notebook) => (
        <Room
          key={notebook.id}
          initial={notebook}
          active={notebook.id === current.id}
          path={path}
          navigate={navigate}
          drafts={drafts}
          onGone={onGone}
        />
      ))}
      <p className="sr-only" role="status">
        {news}
      </p>
    </div>
  )
}
