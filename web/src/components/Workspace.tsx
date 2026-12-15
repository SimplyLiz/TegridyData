import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import type { AnswerView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import { useAnswers } from '../hooks/useAnswers.ts'
import { useImportNews } from '../hooks/useImportNews.ts'
import { useNotebook } from '../hooks/useNotebook.ts'
import { useUploads } from '../hooks/useUploads.ts'
import { numberCitations } from '../lib/answer.ts'
import { Chat } from './Chat.tsx'
import { Evidence, type Opened } from './Evidence.tsx'
import { PathLink } from './PathLink.tsx'
import { Sources } from './Sources.tsx'
import { Thread } from './Thread.tsx'

type Area = 'quellen' | 'fragen' | 'beleg'

interface Props {
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  onOpenAdmin: () => void
  onLoggedOut: () => void
}

export function Workspace({ draft, setDraft, onOpenAdmin, onLoggedOut }: Props) {
  const { notebook, error, reload, mutate } = useNotebook()
  const answers = useAnswers(notebook?.id ?? null)
  const uploads = useUploads(notebook?.id ?? null, mutate)
  const [area, setArea] = useState<Area>('fragen')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [dropping, setDropping] = useState(false)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [news, setNews] = useState('')
  const returnTo = useRef<HTMLElement | null>(null)
  useImportNews(notebook, setNews)

  const open = useCallback((next: Opened) => {
    returnTo.current = document.activeElement as HTMLElement | null
    setOpened(next)
    setArea('beleg')
  }, [])

  const openCitation = useCallback(
    (answer: AnswerView, number: number) => {
      const { list } = numberCitations(answer)
      const index = list.findIndex((entry) => entry.number === number)
      if (index >= 0) open({ kind: 'citation', answerId: answer.id, list, index })
    },
    [open],
  )

  const close = useCallback(() => {
    setOpened(null)
    setArea(returnTo.current?.closest('.sources') ? 'quellen' : 'fragen')
    const target = returnTo.current
    requestAnimationFrame(() => target?.isConnected && target.focus())
  }, [])

  const ask = async (question: string) => {
    setArea('fragen')
    setNews('Quellen werden durchsucht.')
    // Nur das eigene Fragefeld leeren, „Erneut fragen“ lässt einen Entwurf stehen.
    setDraft((current) => (current.trim() === question ? '' : current))
    const answer = await answers.ask(question, () =>
      setDraft((current) => (current.trim() ? `${question}\n\n${current}` : question)),
    )
    setNews(answer ? answerNews(answer) : 'Die Antwort ist nicht angekommen.')
  }

  const logout = async () => {
    try {
      await api.logout()
      onLoggedOut()
    } catch (reason) {
      setLogoutError(messageOf(reason))
    }
  }

  useFileDrop(setDropping, (files) => {
    setArea('quellen')
    void uploads.add(files)
  })

  if (!notebook) {
    return (
      <main className="boot" aria-busy={!error}>
        {error && (
          <>
            <p role="alert">{error}</p>
            <button type="button" className="button" onClick={reload}>
              Erneut laden
            </button>
          </>
        )}
      </main>
    )
  }

  // Ein weiterer Bereich ist ein Eintrag hier, eine Spalte in layout.css und seine Komponente unten.
  const areas: { id: Area; label: string }[] = [
    { id: 'quellen', label: 'Quellen' },
    { id: 'fragen', label: 'Fragen' },
    ...(opened
      ? [{ id: 'beleg' as const, label: opened.kind === 'citation' ? 'Beleg' : 'Original' }]
      : []),
  ]

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape ist nur eine Abkürzung für „Schließen“.
    <div
      className="workspace"
      data-area={area}
      data-opened={opened !== null}
      onKeyDown={(event) => event.key === 'Escape' && opened && close()}
    >
      <header className="topbar">
        <h1>{notebook.name}</h1>
        {logoutError && (
          <p className="error-text" role="alert">
            {logoutError}
          </p>
        )}
        <PathLink href="/admin" className="topbar-link" onOpen={onOpenAdmin}>
          Admin
        </PathLink>
        <button type="button" className="button quiet" onClick={logout}>
          Abmelden
        </button>
      </header>
      <Sources
        notebook={notebook}
        pollError={error}
        uploads={uploads}
        mutate={mutate}
        onDeleted={() => void answers.reload()}
        onOpen={(textId, title) => open({ kind: 'document', textId, title })}
        openTextId={opened?.kind === 'document' ? opened.textId : null}
      />
      <Chat
        notebook={notebook}
        state={answers}
        draft={draft}
        setDraft={setDraft}
        onAsk={ask}
        onOpenCitation={openCitation}
        onShowSources={() => setArea('quellen')}
        onAddFiles={(files) => {
          setArea('quellen')
          void uploads.add(files)
        }}
        active={
          opened?.kind === 'citation'
            ? { answerId: opened.answerId, number: opened.list[opened.index]?.number ?? 0 }
            : null
        }
      />
      {opened && (
        <Evidence opened={opened} sources={notebook.sources} onChange={setOpened} onClose={close} />
      )}
      {opened?.kind === 'citation' && <Thread />}
      <nav className="areas" aria-label="Bereiche">
        {areas.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={area === id ? 'page' : undefined}
            onClick={() => setArea(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {dropping && (
        <div className="drop-overlay" aria-hidden="true">
          <p>Dateien ablegen, um sie als Quellen hinzuzufügen</p>
        </div>
      )}
      <p className="sr-only" role="status">
        {news}
      </p>
    </div>
  )
}

function answerNews(answer: AnswerView): string {
  if (answer.searchStatus === 'fehler') return 'Die Suche ist fehlgeschlagen.'
  if (answer.searchStatus === 'leer') return 'Keine durchsuchbare Quelle ausgewählt.'
  return answer.status === 'fertig' ? 'Die Antwort ist fertig.' : 'Die Antwort ist unvollständig.'
}

/** Ablegen gilt im ganzen Fenster, sonst öffnet der Browser eine danebengefallene Datei. */
function useFileDrop(setDropping: (dropping: boolean) => void, onFiles: (files: File[]) => void) {
  const latest = useRef(onFiles)
  useEffect(() => {
    latest.current = onFiles
  })
  useEffect(() => {
    let depth = 0
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth++
      setDropping(true)
    }
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDropping(false)
    }
    const over = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault()
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setDropping(false)
      latest.current([...(event.dataTransfer?.files ?? [])])
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [setDropping])
}
