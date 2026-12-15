import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { useAnswers } from '../hooks/useAnswers.ts'
import { useChats } from '../hooks/useChats.ts'
import { type Drafts, draftKey } from '../hooks/useDrafts.ts'
import { useKnowledge } from '../hooks/useKnowledge.ts'
import { useNotebook } from '../hooks/useNotebook.ts'
import type { Navigate } from '../hooks/usePath.ts'
import { useUploads } from '../hooks/useUploads.ts'
import { chatIdOf, chatPath } from '../lib/route.ts'
import { ChatHead } from './ChatHead.tsx'
import { Workspace } from './Workspace.tsx'

interface Props {
  initial: NotebookView
  active: boolean
  path: string
  navigate: Navigate
  drafts: Drafts
  onGone: (id: string) => void
}

/**
 * Alles, was zu genau einem Notebook gehört. Jedes hat seinen eigenen Raum, der beim Wechseln
 * bestehen bleibt und nur nichts mehr zeigt: Laufende Antworten und Uploads enden so immer dort,
 * wo sie begonnen haben.
 */
export function Room({ initial, active, path, navigate, drafts, onGone }: Props) {
  const { id } = initial
  const state = useNotebook(
    initial,
    active,
    useCallback(() => onGone(id), [onGone, id]),
  )
  const chats = useChats(id, active)
  // Beim Zurückkommen ins Notebook ist derselbe Chat offen wie vorher.
  const [lastId, setLastId] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  // Wer hier selbst gelöscht hat, braucht keinen Hinweis, dass der Chat fehlt.
  const deleted = useRef(new Set<string>())
  const wanted = active ? chatIdOf(path) : null
  const byId = (chatId: string | null) => chats.chats?.find((chat) => chat.id === chatId)
  const chat = byId(wanted) ?? byId(lastId) ?? chats.chats?.[0]
  const chatId = chat?.id ?? null
  const answers = useAnswers(chatId, active, chats.refresh)
  const knowledge = useKnowledge(state.notebook, active)
  // Antworten tragen den heutigen Stand ihrer Konflikte. Ändert er sich, sind sie neu zu holen.
  const standing =
    knowledge.view &&
    JSON.stringify([
      knowledge.view.revision,
      knowledge.view.conflicts.map(({ id, status }) => [id, status]),
    ])
  const loadedFor = useRef<string | null>(null)
  const { reload } = answers
  useEffect(() => {
    if (!active || !standing) return
    const first = loadedFor.current === null
    if (loadedFor.current === standing) return
    loadedFor.current = standing
    if (!first) void reload()
  }, [active, standing, reload])
  const uploads = useUploads(id, state.mutate)
  const [news, setNews] = useState('')
  const { set } = drafts
  const key = draftKey(id, chatId ?? '')
  const setDraft = useCallback((change: SetStateAction<string>) => set(key, change), [set, key])

  useEffect(() => {
    if (!active || !chatId) return
    setLastId(chatId)
    if (wanted === chatId) return
    setMissing(wanted !== null && !deleted.current.has(wanted))
    navigate(chatPath(id, chatId), 'replace')
  }, [active, id, chatId, wanted, navigate])

  const show = (next: string, how?: 'push' | 'replace') => {
    setMissing(false)
    navigate(chatPath(id, next), how)
  }

  if (!active) return null
  if (!chat) {
    return (
      <main className="boot" aria-busy={!chats.error}>
        {chats.error && (
          <>
            <p role="alert">{chats.error}</p>
            <button type="button" className="button" onClick={() => void chats.refresh()}>
              Erneut laden
            </button>
          </>
        )}
      </main>
    )
  }
  return (
    <Workspace
      state={state}
      answers={answers}
      chatId={chat.id}
      knowledge={knowledge}
      onShowChat={show}
      chatHead={
        <ChatHead
          state={{
            ...chats,
            remove: (gone) => {
              deleted.current.add(gone)
              return chats.remove(gone)
            },
          }}
          current={chat}
          running={answers.running}
          missing={missing}
          onDismissMissing={() => setMissing(false)}
          onShow={show}
          announce={setNews}
        />
      }
      uploads={uploads}
      draft={drafts.byChat[key] ?? ''}
      setDraft={setDraft}
      news={news}
      setNews={setNews}
    />
  )
}
