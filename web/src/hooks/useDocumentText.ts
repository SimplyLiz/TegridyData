import { useEffect, useRef, useState } from 'react'
import type { DocumentTextView } from '../../../src/shared/api.ts'
import { ApiFailure, api, messageOf } from '../api.ts'

type Loaded =
  | { state: 'laedt' }
  | { state: 'da'; document: DocumentTextView }
  | { state: 'geloescht' }
  | { state: 'fehler'; message: string }

/** Texte sind unveränderlich und dürfen deshalb im Speicher bleiben. */
const maxCached = 8

export function useDocumentText(textId: string | null): { loaded: Loaded; retry: () => void } {
  const cache = useRef(new Map<string, DocumentTextView>())
  const [result, setResult] = useState<{ textId: string; loaded: Loaded } | null>(null)
  const [attempt, setAttempt] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt löst das erneute Laden aus.
  useEffect(() => {
    if (textId === null) return
    const known = cache.current.get(textId)
    if (known) {
      setResult({ textId, loaded: { state: 'da', document: known } })
      return
    }
    setResult({ textId, loaded: { state: 'laedt' } })
    const abort = new AbortController()
    api.text(textId, abort.signal).then(
      (document) => {
        if (abort.signal.aborted) return
        const oldest = cache.current.keys().next().value
        if (cache.current.size >= maxCached && oldest) cache.current.delete(oldest)
        cache.current.set(textId, document)
        setResult({ textId, loaded: { state: 'da', document } })
      },
      (reason) => {
        if (abort.signal.aborted) return
        const gone = reason instanceof ApiFailure && reason.status === 404
        setResult({
          textId,
          loaded: gone ? { state: 'geloescht' } : { state: 'fehler', message: messageOf(reason) },
        })
      },
    )
    return () => abort.abort()
  }, [textId, attempt])

  return {
    // Direkt nach einem Wechsel gehört das Ergebnis noch zum vorigen Text.
    loaded: result && result.textId === textId ? result.loaded : { state: 'laedt' },
    retry: () => setAttempt((n) => n + 1),
  }
}
