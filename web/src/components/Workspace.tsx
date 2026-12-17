import {
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { AnswerView } from '../../../src/shared/api.ts'
import type { PlaceView } from '../../../src/shared/knowledge.ts'
import { api, messageOf } from '../api.ts'
import type { AnswersState } from '../hooks/useAnswers.ts'
import { useImportNews } from '../hooks/useImportNews.ts'
import type { KnowledgeState } from '../hooks/useKnowledge.ts'
import { useKnowledgeNews } from '../hooks/useKnowledgeNews.ts'
import type { NotebookState } from '../hooks/useNotebook.ts'
import { usePanes } from '../hooks/usePanes.ts'
import type { useUploads } from '../hooks/useUploads.ts'
import { numberCitations } from '../lib/answer.ts'
import { coverageOf, pendingOf } from '../lib/knowledge.ts'
import { withLayoutTransition } from '../lib/scroll.ts'
import { titlesOf } from '../lib/title.ts'
import { Chat } from './Chat.tsx'
import { Evidence, type Opened } from './Evidence.tsx'
import { Icon } from './Icon.tsx'
import { type CenterView, KnowledgeProvider } from './knowledge/context.ts'
import { KnowledgePane } from './knowledge/KnowledgePane.tsx'
import { Sources } from './Sources.tsx'
import { Splitter } from './Splitter.tsx'
import { Thread } from './Thread.tsx'

/** Was ein schmales Fenster zeigt. In der Mitte stehen Fragen oder Wissen. */
type Area = 'quellen' | 'mitte' | 'beleg'

const chatView: CenterView = { kind: 'chat' }

interface Props {
  state: NotebookState
  answers: AnswersState
  chatId: string
  knowledge: KnowledgeState
  onShowChat: (chatId: string) => void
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
  const { state, answers, chatId, knowledge, onShowChat, chatHead, uploads } = props
  const { draft, setDraft, news, setNews } = props
  const { notebook, error, reload, mutate } = state
  const [area, setArea] = useState<Area>('mitte')
  // Der letzte Eintrag ist zu sehen, „Zurück“ nimmt ihn weg.
  const [views, setViews] = useState<CenterView[]>([chatView])
  const view = views.at(-1) ?? chatView
  const [targetId, setTargetId] = useState<string | null>(null)
  const [panes, setPanes] = usePanes()
  // Beim Untersuchen gehört der Platz den Belegen. Was man dort ausklappt, gilt nur dort, die
  // gemerkte Aufteilung bleibt unberührt und ist beim Zurückkehren wieder da.
  const investigating = view.kind === 'konflikt'
  const [sourcesShown, setSourcesShown] = useState(false)
  const sourcesClosed = investigating ? !sourcesShown : panes.sourcesClosed
  const closeSources = (closed: boolean) =>
    investigating ? setSourcesShown(!closed) : setPanes({ sourcesClosed: closed })
  useEffect(() => {
    if (!investigating) setSourcesShown(false)
  }, [investigating])
  const [opened, setOpened] = useState<Opened | null>(null)
  const [dropping, setDropping] = useState(false)
  const returnTo = useRef<HTMLElement | null>(null)
  useImportNews(notebook, setNews)
  useKnowledgeNews(notebook, knowledge.view, setNews)

  // Nur ein neuer Spaltenschnitt gleitet, der Wechsel zwischen Belegen scrollt schon selbst.
  const shown = useRef(false)
  shown.current = opened !== null && !panes.evidenceClosed && area === 'beleg'

  const open = useCallback(
    (next: Opened) => {
      returnTo.current = document.activeElement as HTMLElement | null
      const update = () => {
        setOpened(next)
        setPanes({ evidenceClosed: false })
        setArea('beleg')
      }
      if (shown.current) update()
      else withLayoutTransition(update)
    },
    [setPanes],
  )

  const openCitation = useCallback(
    (answer: AnswerView, number: number) => {
      const { list } = numberCitations(answer)
      const index = list.findIndex((entry) => entry.number === number)
      if (index >= 0) open({ kind: 'citation', answerId: answer.id, list, index })
    },
    [open],
  )

  const close = useCallback(() => {
    withLayoutTransition(() => {
      setOpened(null)
      setArea(returnTo.current?.closest('.sources') ? 'quellen' : 'mitte')
    })
    const target = returnTo.current
    requestAnimationFrame(() => target?.isConnected && target.focus())
  }, [])

  const show = useCallback((next: CenterView) => {
    // Ein Faden braucht seinen Anfang, und der steht in der Ansicht, die gerade verschwindet.
    setOpened((current) => (current?.kind === 'document' ? current : null))
    setViews((all) =>
      next.kind === 'chat'
        ? [chatView]
        : next.kind === 'übersicht'
          ? [chatView, next]
          : [...all, next],
    )
    setArea('mitte')
  }, [])
  const back = () => {
    setOpened((current) => (current?.kind === 'document' ? current : null))
    setViews((all) => (all.length > 1 ? all.slice(0, -1) : all))
  }
  const openPlace = useCallback(
    (key: string, place: PlaceView) => open({ kind: 'place', key, place }),
    [open],
  )
  const showAnswer = useCallback(
    (target: string, answerId: string) => {
      setTargetId(answerId)
      show(chatView)
      if (target !== chatId) onShowChat(target)
    },
    [chatId, onShowChat, show],
  )
  const context = useMemo(
    () => ({
      notebookId: notebook.id,
      knowledge,
      coverage: coverageOf(knowledge, notebook),
      titleOf: titlesOf(notebook.sources),
      show,
      showAnswer,
      openPlace,
      activeKey: opened?.kind === 'place' ? opened.key : null,
    }),
    [notebook, knowledge, show, showAnswer, openPlace, opened],
  )

  // Ein Beleg gehört zu einer Antwort des Chats, ein Original zum Notebook.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur der Wechsel zählt.
  useEffect(() => {
    setOpened((current) => (current?.kind === 'document' ? current : null))
    setViews([chatView])
    setArea('mitte')
  }, [chatId])

  const ask = async (question: string) => {
    setArea('mitte')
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
    closeSources(false)
    setArea('quellen')
    void uploads.add(files)
  })

  const include = (versionId: string) => {
    mutate(() => api.select(versionId, true)).then(
      () => setNews('Die frühere Fassung wird jetzt mit durchsucht.'),
      (reason) => setNews(messageOf(reason)),
    )
  }
  const showSources = () => {
    closeSources(false)
    setArea('quellen')
  }
  const inChat = view.kind === 'chat'
  const before = views.at(-2)
  const evidenceShown = opened !== null && !panes.evidenceClosed
  const widths = {
    ...(panes.sourcesWidth && { '--quellen-breite': `${panes.sourcesWidth}px` }),
    ...(panes.evidenceWidth && { '--beleg-breite': `${panes.evidenceWidth}px` }),
  } as CSSProperties

  const areas: {
    id: string
    label: string
    pending?: ReturnType<typeof pendingOf>
    current: boolean
    onShow: () => void
  }[] = [
    {
      id: 'quellen',
      label: 'Quellen',
      current: area === 'quellen',
      onShow: () => setArea('quellen'),
    },
    {
      id: 'fragen',
      label: 'Fragen',
      current: area === 'mitte' && inChat,
      onShow: () => (inChat ? setArea('mitte') : show(chatView)),
    },
    {
      id: 'konflikte',
      label: 'Konflikte',
      pending: pendingOf(knowledge.view),
      current: area === 'mitte' && !inChat,
      onShow: () => (inChat ? show({ kind: 'übersicht' }) : setArea('mitte')),
    },
    ...(opened
      ? [
          {
            id: 'beleg',
            label: opened.kind === 'document' ? 'Original' : 'Beleg',
            current: area === 'beleg',
            onShow: () => setArea('beleg'),
          },
        ]
      : []),
  ]

  return (
    <KnowledgeProvider value={context}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape ist nur eine Abkürzung für „Schließen“. */}
      <div
        className="workspace"
        data-area={area}
        data-opened={evidenceShown}
        data-sources={sourcesClosed ? 'zu' : 'offen'}
        data-evidence={opened === null ? undefined : panes.evidenceClosed ? 'zu' : 'offen'}
        data-sized={panes.evidenceWidth !== null}
        style={widths}
        onKeyDown={(event) => event.key === 'Escape' && opened && close()}
      >
        <Rail
          side="sources"
          label="Quellen"
          closed={sourcesClosed}
          onOpen={() => closeSources(false)}
        />
        <Sources
          notebook={notebook}
          pollError={error}
          uploads={uploads}
          mutate={mutate}
          onDeleted={() => void answers.reload()}
          announce={setNews}
          onOpen={(textId, title) => open({ kind: 'document', textId, title })}
          openTextId={opened?.kind === 'document' ? opened.textId : null}
          onCollapse={() => closeSources(true)}
        />
        {!sourcesClosed && (
          <Splitter
            label="Breite der Quellen"
            pane="sources"
            edge="rechts"
            min={224}
            max={480}
            onResize={(sourcesWidth) => setPanes({ sourcesWidth })}
            onClose={() => closeSources(true)}
          />
        )}
        <section className="chat center" aria-labelledby="chat-title" hidden={!inChat}>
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
            onShowSources={showSources}
            onAddFiles={(files) => {
              showSources()
              void uploads.add(files)
            }}
            active={
              opened?.kind === 'citation'
                ? { answerId: opened.answerId, number: opened.list[opened.index]?.number ?? 0 }
                : null
            }
            targetId={targetId}
            onTargetShown={() => setTargetId(null)}
            visible={inChat}
          />
        </section>
        {view.kind !== 'chat' && (
          <KnowledgePane
            view={view}
            backLabel={!before || before.kind === 'chat' ? 'Zur Unterhaltung' : 'Zurück'}
            onBack={back}
            notebook={notebook}
            onInclude={include}
          />
        )}
        {evidenceShown && (
          <Splitter
            label="Breite des Originals"
            pane="evidence"
            edge="links"
            min={320}
            max={1200}
            onResize={(evidenceWidth) => setPanes({ evidenceWidth })}
            onClose={() => setPanes({ evidenceClosed: true })}
          />
        )}
        {opened && (
          <>
            <Rail
              side="evidence"
              label="Original"
              closed={panes.evidenceClosed}
              onOpen={() => setPanes({ evidenceClosed: false })}
            />
            <Evidence
              opened={opened}
              sources={notebook.sources}
              onChange={setOpened}
              onClose={close}
              onCollapse={() => setPanes({ evidenceClosed: true })}
            />
          </>
        )}
        {evidenceShown && opened.kind !== 'document' && <Thread />}
        <nav className="areas" aria-label="Bereiche">
          {areas.map(({ id, label, pending, current, onShow }) => (
            <button
              key={id}
              type="button"
              aria-current={current ? 'page' : undefined}
              onClick={onShow}
            >
              {label}
              {pending && (
                <span className="badge">
                  {pending.count}
                  <span className="sr-only"> {pending.label}</span>
                </span>
              )}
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
    </KnowledgeProvider>
  )
}

/** Schmaler Streifen anstelle einer eingeklappten Spalte. Nur in breiten Fenstern zu sehen. */
function Rail(props: {
  side: 'sources' | 'evidence'
  label: string
  closed: boolean
  onOpen: () => void
}) {
  const { side, label, closed, onOpen } = props
  const button = useRef<HTMLButtonElement>(null)
  const first = useRef(true)
  // Die Schaltfläche zum Einklappen verschwindet mit der Spalte, der Fokus braucht einen neuen Ort.
  useEffect(() => {
    if (closed && !first.current) button.current?.focus()
    first.current = false
  }, [closed])
  if (!closed) return null
  return (
    <div className="rail" data-side={side}>
      <button ref={button} type="button" aria-label={`${label} ausklappen`} onClick={onOpen}>
        <Icon name={side === 'sources' ? 'panelLeft' : 'panelRight'} />
        <span aria-hidden="true">{label}</span>
      </button>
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
