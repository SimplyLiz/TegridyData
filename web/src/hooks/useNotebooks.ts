import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'

export interface NotebooksState {
  /**
   * null, bis die Liste da ist. Maßgeblich für Namen und Reihenfolge, den Stand der Quellen kennt
   * `useNotebook`.
   */
  notebooks: NotebookView[] | null
  error: string | null
  refresh: () => Promise<void>
  create: (name: string) => Promise<NotebookView>
  rename: (id: string, name: string) => Promise<void>
  /** Liefert die übrigen. */
  remove: (id: string) => Promise<NotebookView[]>
}

export function useNotebooks(): NotebooksState {
  const [notebooks, setNotebooks] = useState<NotebookView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Eine Liste, die vor einer Änderung angefragt wurde, darf sie nicht zurücknehmen.
  const changes = useRef(0)

  const refresh = useCallback(async () => {
    const before = changes.current
    try {
      const next = await api.notebooks()
      if (before === changes.current) setNotebooks(next)
      setError(null)
    } catch (reason) {
      setError(messageOf(reason))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const create = useCallback(async (name: string) => {
    const created = await api.createNotebook(name)
    changes.current++
    setNotebooks((all) => [...(all ?? []), created])
    return created
  }, [])

  const rename = useCallback(async (id: string, name: string) => {
    const renamed = await api.renameNotebook(id, name)
    changes.current++
    setNotebooks((all) => all?.map((other) => (other.id === id ? renamed : other)) ?? null)
  }, [])

  const remove = useCallback(async (id: string) => {
    const rest = await api.deleteNotebook(id)
    changes.current++
    setNotebooks(rest)
    return rest
  }, [])

  return { notebooks, error, refresh, create, rename, remove }
}
