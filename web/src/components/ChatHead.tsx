import { useState } from 'react'
import { flushSync } from 'react-dom'
import type { ChatView } from '../../../src/shared/api.ts'
import { messageOf } from '../api.ts'
import type { ChatsState } from '../hooks/useChats.ts'
import { isOpen } from '../lib/knowledge.ts'
import { chatPath } from '../lib/route.ts'
import { Icon } from './Icon.tsx'
import { ItemMenu } from './ItemMenu.tsx'
import { useKnowledgeContext } from './knowledge/context.ts'

const nameOf = (chat: ChatView) => chat.name ?? 'Neuer Chat'

interface Props {
  state: ChatsState
  current: ChatView
  /** Chats, in denen gerade eine Antwort entsteht. */
  running: ReadonlySet<string>
  /** Der Chat aus der Adresse fehlt, geöffnet ist ein anderer. */
  missing: boolean
  onDismissMissing: () => void
  onShow: (chatId: string, how?: 'push' | 'replace') => void
  announce: (news: string) => void
}

/** Leiste über dem Verlauf: Chat wechseln, umbenennen, löschen und einen neuen beginnen. */
export function ChatHead(props: Props) {
  const { state, current, running, onShow, announce } = props
  const [error, setError] = useState<string | null>(null)

  const create = async () => {
    setError(null)
    try {
      const created = await state.create()
      // Sofort zeichnen: Erst danach gibt es das Fragefeld des neuen Chats.
      flushSync(() => onShow(created.id))
      document.getElementById('question')?.focus()
      announce('Ein neuer Chat ist geöffnet.')
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  return (
    <>
      <div className="chat-head">
        <ItemMenu
          kind="Chat"
          listLabel="Chats"
          items={(state.chats ?? []).map((chat) => ({
            id: chat.id,
            name: nameOf(chat),
            href: chatPath(chat.notebookId, chat.id),
            note: running.has(chat.id) ? 'antwortet …' : undefined,
          }))}
          current={{ id: current.id, name: nameOf(current) }}
          deleteWarning="Alle Fragen und Antworten darin werden mitgelöscht, die Quellen bleiben."
          onOpened={() => void state.refresh()}
          onShow={(chat) => {
            onShow(chat.id)
            announce(`Chat ${chat.name} ist geöffnet.`)
          }}
          onRename={async (name) => {
            await state.rename(current.id, name)
            announce(`Der Chat heißt jetzt ${name}.`)
          }}
          onDelete={async () => {
            const [next] = await state.remove(current.id)
            if (!next) return
            onShow(next.id, 'replace')
            announce(`Der Chat ist gelöscht. Chat ${nameOf(next)} ist geöffnet.`)
          }}
        />
        <ConflictsButton />
        <button type="button" className="button small" onClick={() => void create()}>
          <Icon name="plus" />
          Neuer Chat
        </button>
      </div>
      {error && (
        <p className="chat-note error-text" role="alert">
          {error}
        </p>
      )}
      {props.missing && (
        <div className="chat-note" role="alert">
          <p>Den gesuchten Chat gibt es nicht oder nicht mehr. Geöffnet ist „{nameOf(current)}“.</p>
          <button type="button" className="link" onClick={props.onDismissMissing}>
            Ausblenden
          </button>
        </div>
      )}
    </>
  )
}

/** Einstieg in die Konflikte. Eine Zahl steht nur da, wenn sie etwas aussagt. */
function ConflictsButton() {
  const { knowledge, show } = useKnowledgeContext()
  const open = knowledge.view?.conflicts.filter(isOpen).length ?? 0
  const reviews = knowledge.view?.decisions.filter((decision) => decision.review).length ?? 0
  return (
    <button
      type="button"
      className="button small conflicts-button only-wide"
      data-open={open + reviews > 0}
      onClick={() => show({ kind: 'übersicht' })}
    >
      <Icon name="conflict" />
      Konflikte
      {open > 0 && <span className="count">{open} offen</span>}
      {open === 0 && reviews > 0 && <span className="count">{reviews} zu prüfen</span>}
    </button>
  )
}
