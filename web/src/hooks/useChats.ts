import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'

export interface ChatsState {
  /** null, bis die Liste da ist. Zuletzt benutzte zuerst. */
  chats: ChatView[] | null
  error: string | null
  refresh: () => Promise<void>
  create: () => Promise<ChatView>
  rename: (id: string, name: string) => Promise<void>
  /** Liefert die übrigen, mindestens einen. */
  remove: (id: string) => Promise<ChatView[]>
}

export function useChats(notebookId: string, active: boolean): ChatsState {
  const [chats, setChats] = useState<ChatView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Eine Liste, die vor einer Änderung angefragt wurde, darf sie nicht zurücknehmen.
  const changes = useRef(0)

  const refresh = useCallback(async () => {
    try {
      let next: ChatView[]
      let before: number
      do {
        before = changes.current
        next = await api.chats(notebookId)
      } while (before !== changes.current)
      setChats(next)
      setError(null)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }, [notebookId])

  useEffect(() => {
    if (active) void refresh()
  }, [active, refresh])

  const create = useCallback(async () => {
    const created = await api.createChat(notebookId)
    changes.current++
    setChats((all) => [created, ...(all ?? []).filter((other) => other.id !== created.id)])
    return created
  }, [notebookId])

  const rename = useCallback(async (id: string, name: string) => {
    const renamed = await api.renameChat(id, name)
    changes.current++
    setChats((all) => all?.map((other) => (other.id === id ? renamed : other)) ?? null)
  }, [])

  const remove = useCallback(async (id: string) => {
    const rest = await api.deleteChat(id)
    changes.current++
    setChats(rest)
    return rest
  }, [])

  return { chats, error, refresh, create, rename, remove }
}
