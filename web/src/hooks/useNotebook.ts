import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { ApiFailure, api, messageOf } from '../api.ts'
import { hasRunningImport } from '../lib/format.ts'

const pollMs = 700
const pollAfterErrorMs = 4000

export interface NotebookState {
  notebook: NotebookView
  /** Laden oder Abfragen ist gescheitert. Der letzte bekannte Stand bleibt sichtbar. */
  error: string | null
  reload: () => Promise<void>
  /** Führt eine Änderung aus und übernimmt das Ergebnis. `preview` zeigt sie sofort an. */
  mutate: (
    change: () => Promise<NotebookView>,
    preview?: (notebook: NotebookView) => NotebookView,
  ) => Promise<void>
}

/**
 * Stand eines Notebooks. `active` ist es, solange es zu sehen ist: Nur dann wird abgefragt, beim
 * Zurückkehren einmal neu geladen. `onGone` meldet, dass es das Notebook nicht mehr gibt.
 */
export function useNotebook(
  initial: NotebookView,
  active: boolean,
  onGone: () => void,
): NotebookState {
  const [notebook, setNotebook] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const notebookId = initial.id
  // Eine Abfrage, die vor einer Änderung begann, darf deren Ergebnis nicht überschreiben.
  const epoch = useRef(0)
  const inFlight = useRef(0)

  const reload = useCallback(async () => {
    const startedAt = epoch.current
    try {
      const next = await api.notebook(notebookId)
      if (startedAt === epoch.current && inFlight.current === 0) setNotebook(next)
      setError(null)
    } catch (reason) {
      if (reason instanceof ApiFailure && reason.status === 404) return onGone()
      setError(messageOf(reason))
    }
    setAttempt((n) => n + 1)
  }, [notebookId, onGone])

  const mutate = useCallback<NotebookState['mutate']>(
    async (change, preview) => {
      epoch.current++
      inFlight.current++
      const startedAt = epoch.current
      if (preview) setNotebook(preview)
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
    if (active) void reload()
  }, [active, reload])

  const importing = active && hasRunningImport(notebook)
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt stößt die nächste Abfrage an.
  useEffect(() => {
    if (!importing) return
    const timer = setTimeout(reload, error ? pollAfterErrorMs : pollMs)
    return () => clearTimeout(timer)
  }, [importing, attempt, error, notebook, reload])

  return { notebook, error, reload, mutate }
}
