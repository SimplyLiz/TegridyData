import { useCallback, useEffect, useState } from 'react'

/** Pfad der Adresszeile. Zwei Ansichten brauchen keinen Router. */
export function usePath(): [string, (path: string) => void] {
  const [path, setPath] = useState(location.pathname)
  useEffect(() => {
    const sync = () => setPath(location.pathname)
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  const navigate = useCallback((next: string) => {
    history.pushState(null, '', next)
    setPath(next)
  }, [])
  return [path, navigate]
}
