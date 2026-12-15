import { type SetStateAction, useCallback, useEffect, useState } from 'react'

const key = 'entwuerfe-chats'

/** Schlüssel ist `draftKey`. */
type ByChat = Readonly<Record<string, string>>

export const draftKey = (notebookId: string, chatId: string) => `${notebookId}/${chatId}`

export interface Drafts {
  byChat: ByChat
  any: boolean
  set: (key: string, change: SetStateAction<string>) => void
  /** Entwürfe gelöschter Notebooks gehen mit. */
  keepOnly: (notebookIds: readonly string[]) => void
}

/** Entwürfe im Fragefeld, je Chat. Überstehen Login und Neuladen, nicht das Schließen des Tabs. */
export function useDrafts(): Drafts {
  const [byChat, setByChat] = useState(read)
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(byChat))
    } catch {
      // Ohne Speicher bleiben die Entwürfe im Zustand der App.
    }
  }, [byChat])

  const set = useCallback<Drafts['set']>(
    (id, change) =>
      setByChat((all) => ({
        ...all,
        [id]: typeof change === 'function' ? change(all[id] ?? '') : change,
      })),
    [],
  )
  const keepOnly = useCallback<Drafts['keepOnly']>(
    (ids) =>
      setByChat((all) =>
        Object.fromEntries(
          Object.entries(all).filter(([key]) => ids.includes(key.split('/')[0] ?? '')),
        ),
      ),
    [],
  )
  const any = Object.values(byChat).some((draft) => draft.trim() !== '')
  return { byChat, any, set, keepOnly }
}

function read(): ByChat {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string'
      }),
    )
  } catch {
    return {}
  }
}
