import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import type { KnowledgeView } from '../../../src/shared/knowledge.ts'
import { ApiFailure, api, messageOf } from '../api.ts'
import { isRunning, type KnowledgeSource } from '../lib/knowledge.ts'

const pollMs = 900
const pollAfterErrorMs = 4000

export interface KnowledgeState extends KnowledgeSource {
  reload: () => Promise<void>
  /** Führt eine Änderung aus und übernimmt den Stand, den sie liefert. Wirft bei Fehlern. */
  change: (change: () => Promise<KnowledgeView>) => Promise<void>
  retry: (versionId: string) => Promise<void>
}

/** Wissen eines Notebooks. Fragt nach, solange ein Lauf nicht fertig ist. */
export function useKnowledge(notebook: NotebookView, active: boolean): KnowledgeState {
  const { id, revision } = notebook
  const [view, setView] = useState<KnowledgeView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [unsupported, setUnsupported] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // Eine Abfrage, die vor einer Änderung begann, darf deren Ergebnis nicht überschreiben.
  const epoch = useRef(0)

  const reload = useCallback(async () => {
    const startedAt = ++epoch.current
    try {
      const next = await api.knowledge(id)
      if (startedAt !== epoch.current) return
      setView(next)
      setError(null)
      setUnsupported(false)
    } catch (reason) {
      if (startedAt !== epoch.current) return
      if (reason instanceof ApiFailure && reason.status === 404) {
        setUnsupported(true)
        setError(null)
      } else setError(messageOf(reason))
    }
    setAttempt((n) => n + 1)
  }, [id])

  const change = useCallback<KnowledgeState['change']>(
    async (run) => {
      const startedAt = ++epoch.current
      try {
        const next = await run()
        if (startedAt !== epoch.current) return void reload()
        setView(next)
        setError(null)
      } catch (reason) {
        void reload()
        throw reason
      }
    },
    [reload],
  )

  const retry = useCallback(
    async (versionId: string) => {
      await api.retryKnowledge(versionId)
      await reload()
    },
    [reload],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: Jede Änderung am Notebook ändert vielleicht das Wissen.
  useEffect(() => {
    if (active) void reload()
  }, [active, revision, reload])

  const running = active && (view?.runs.some(isRunning) ?? false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt stößt die nächste Abfrage an.
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(reload, error ? pollAfterErrorMs : pollMs)
    return () => clearTimeout(timer)
  }, [running, attempt, error, reload])

  return { view, error, unsupported, reload, change, retry }
}
