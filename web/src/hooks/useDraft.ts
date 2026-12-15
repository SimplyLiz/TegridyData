import { type Dispatch, type SetStateAction, useEffect, useState } from 'react'

const key = 'entwurf'

/** Entwurf im Fragefeld. Übersteht Login und Neuladen, aber nicht das Schließen des Tabs. */
export function useDraft(): [string, Dispatch<SetStateAction<string>>] {
  const [draft, setDraft] = useState(() => {
    try {
      return sessionStorage.getItem(key) ?? ''
    } catch {
      return ''
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(key, draft)
    } catch {
      // Ohne Speicher bleibt der Entwurf im Zustand der App.
    }
  }, [draft])
  return [draft, setDraft]
}
