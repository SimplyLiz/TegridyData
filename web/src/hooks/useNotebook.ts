import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import { hasRunningImport } from '../lib/format.ts'

const pollMs = 700
const pollAfterErrorMs = 4000

export interface NotebookState {
  notebook: NotebookView | null
  /** Laden oder Abfragen ist gescheitert. Der letzte bekannte Stand bleibt sichtbar. */
  error: string | null
  reload: () => Promise<void>
  /** Führt eine Änderung aus und übernimmt das Ergebnis. `preview` zeigt sie sofort an. */
  mutate: (
    change: () => Promise<NotebookView>,
    preview?: (notebook: NotebookView) => NotebookView,
  ) => Promise<void>
}

export function useNotebook(): NotebookState {
  const [notebook, setNotebook] = useState<NotebookView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const notebookId = useRef<string | null>(null)
  // Eine Abfrage, die vor einer Änderung begann, darf deren Ergebnis nicht überschreiben.
  const epoch = useRef(0)
  const inFlight = useRef(0)

  const reload = useCallback(async () => {
    const startedAt = epoch.current
    try {
      const known = notebookId.current
      const next = known ? await api.notebook(known) : (await api.notebooks())[0]
      if (!next) throw new Error('kein Notebook')
      notebookId.current = next.id
      if (startedAt === epoch.current && inFlight.current === 0) setNotebook(next)
      setError(null)
    } catch (reason) {
      setError(messageOf(reason))
    }
    setAttempt((n) => n + 1)
  }, [])

  const mutate = useCallback<NotebookState['mutate']>(
    async (change, preview) => {
      epoch.current++
      inFlight.current++
      const startedAt = epoch.current
      if (preview) setNotebook((current) => current && preview(current))
      let failed = false
      try {
        const next = await change()
        if (startedAt === epoch.current) setNotebook(next)
      } catch (reason) {
        failed = true
        throw reason
      } finally {
        inFlight.current--
        // Nach überlappenden Änderungen ist unklar, welche Antwort die neueste ist.
        const overlapped = startedAt !== epoch.current
        epoch.current++
        if (inFlight.current === 0 && (overlapped || failed)) void reload()
      }
    },
    [reload],
  )

  useEffect(() => {
    void reload()
  }, [reload])

  const importing = notebook !== null && hasRunningImport(notebook)
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt stößt die nächste Abfrage an.
  useEffect(() => {
    if (!importing) return
    const timer = setTimeout(reload, error ? pollAfterErrorMs : pollMs)
    return () => clearTimeout(timer)
  }, [importing, attempt, error, notebook, reload])

  return { notebook, error, reload, mutate }
}
