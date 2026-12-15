import { type SetStateAction, useCallback, useEffect, useState } from 'react'

const key = 'entwuerfe'

type ByNotebook = Readonly<Record<string, string>>

export interface Drafts {
  byNotebook: ByNotebook
  any: boolean
  set: (notebookId: string, change: SetStateAction<string>) => void
  /** Entwürfe gelöschter Notebooks gehen mit. */
  keepOnly: (notebookIds: readonly string[]) => void
}

/** Entwürfe im Fragefeld, je Notebook. Überstehen Login und Neuladen, nicht das Schließen des Tabs. */
export function useDrafts(): Drafts {
  const [byNotebook, setByNotebook] = useState(read)
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(byNotebook))
    } catch {
      // Ohne Speicher bleiben die Entwürfe im Zustand der App.
    }
  }, [byNotebook])

  const set = useCallback<Drafts['set']>(
    (id, change) =>
      setByNotebook((all) => ({
        ...all,
        [id]: typeof change === 'function' ? change(all[id] ?? '') : change,
      })),
    [],
  )
  const keepOnly = useCallback<Drafts['keepOnly']>(
    (ids) =>
      setByNotebook((all) =>
        Object.fromEntries(Object.entries(all).filter(([id]) => ids.includes(id))),
      ),
    [],
  )
  const any = Object.values(byNotebook).some((draft) => draft.trim() !== '')
  return { byNotebook, any, set, keepOnly }
}

function read(): ByNotebook {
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
