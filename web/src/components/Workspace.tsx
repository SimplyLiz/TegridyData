import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { AnswerView } from '../../../src/shared/api.ts'
import type { AnswersState } from '../hooks/useAnswers.ts'
import { useImportNews } from '../hooks/useImportNews.ts'
import type { NotebookState } from '../hooks/useNotebook.ts'
import type { useUploads } from '../hooks/useUploads.ts'
import { numberCitations } from '../lib/answer.ts'
import { Chat } from './Chat.tsx'
import { Evidence, type Opened } from './Evidence.tsx'
import { Sources } from './Sources.tsx'
import { Thread } from './Thread.tsx'

type Area = 'quellen' | 'fragen' | 'beleg'

interface Props {
  state: NotebookState
  answers: AnswersState
  chatId: string
  /** Auswahl des Chats, bleibt beim Wechseln stehen. */
  chatHead: ReactNode
  uploads: ReturnType<typeof useUploads>
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  news: string
  setNews: (news: string) => void
}

/** Bereiche eines Notebooks. Was nur zur Ansicht gehört, etwa der offene Beleg, lebt hier. */
export function Workspace(props: Props) {
  const { state, answers, chatId, chatHead, uploads, draft, setDraft, news, setNews } = props
  const { notebook, error, reload, mutate } = state
  const [area, setArea] = useState<Area>('fragen')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [dropping, setDropping] = useState(false)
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

  // Ein Beleg gehört zu einer Antwort des Chats, ein Original zum Notebook.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur der Wechsel zählt.
  useEffect(() => {
    setOpened((current) => (current?.kind === 'citation' ? null : current))
    setArea('fragen')
  }, [chatId])

  const ask = async (question: string) => {
    setArea('fragen')
    setNews('Quellen werden durchsucht.')
    // Nur das eigene Fragefeld leeren, „Erneut fragen“ lässt einen Entwurf stehen.
    setDraft((current) => (current.trim() === question ? '' : current))
    const answer = await answers.ask(question, () =>
      setDraft((current) => (current.trim() ? `${question}\n\n${current}` : question)),
    )
    setNews(answer ? answerNews(answer) : 'Die Antwort ist nicht angekommen.')
    // Vielleicht gibt es das Notebook nicht mehr.
    if (!answer) void reload()
  }

  useFileDrop(setDropping, (files) => {
    setArea('quellen')
    void uploads.add(files)
  })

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
      <Sources
        notebook={notebook}
        pollError={error}
        uploads={uploads}
        mutate={mutate}
        onDeleted={() => void answers.reload()}
        announce={setNews}
        onOpen={(textId, title) => open({ kind: 'document', textId, title })}
        openTextId={opened?.kind === 'document' ? opened.textId : null}
      />
      <section className="chat" aria-labelledby="chat-title">
        <h2 id="chat-title" className="sr-only">
          Fragen und Antworten
        </h2>
        {chatHead}
        <Chat
          key={chatId}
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
      </section>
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
  const partial = answer.searchStatus === 'teilweise' ? ' Die Suche lief nur zum Teil.' : ''
  return answer.status === 'fertig'
    ? `Die Antwort ist fertig.${partial}`
    : `Die Antwort ist unvollständig.${partial}`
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
