import { useEffect, useState } from 'react'
import type { KnowledgeDiffView, KnowledgeView } from '../../../src/shared/knowledge.ts'
import { ApiFailure, api, messageOf } from '../api.ts'

type Loaded =
  | { state: 'laedt' }
  | { state: 'da'; diff: KnowledgeDiffView }
  | { state: 'geloescht' }
  | { state: 'fehler'; message: string }

/** Wissens-Diff einer Fassung. Er ändert sich mit dem Bestand und wird dann neu geholt. */
export function useDiff(
  versionId: string,
  knowledge: KnowledgeView | null,
): { loaded: Loaded; retry: () => void } {
  const [result, setResult] = useState<{ versionId: string; loaded: Loaded } | null>(null)
  const [attempt, setAttempt] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: Ein neuer Stand oder Versuch lädt erneut.
  useEffect(() => {
    const abort = new AbortController()
    api.diff(versionId, abort.signal).then(
      (diff) => {
        if (!abort.signal.aborted) setResult({ versionId, loaded: { state: 'da', diff } })
      },
      (reason) => {
        if (abort.signal.aborted) return
        const gone = reason instanceof ApiFailure && reason.status === 404
        setResult({
          versionId,
          loaded: gone ? { state: 'geloescht' } : { state: 'fehler', message: messageOf(reason) },
        })
      },
    )
    return () => abort.abort()
  }, [versionId, attempt, knowledge])

  return {
    loaded: result?.versionId === versionId ? result.loaded : { state: 'laedt' },
    retry: () => {
      setResult(null)
      setAttempt((n) => n + 1)
    },
  }
}
