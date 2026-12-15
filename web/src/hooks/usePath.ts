import { useCallback, useEffect, useState } from 'react'

export type Navigate = (path: string, how?: 'push' | 'replace') => void

export function usePath(): [string, Navigate] {
  const [path, setPath] = useState(() => location.pathname)
  useEffect(() => {
    const follow = () => setPath(location.pathname)
    window.addEventListener('popstate', follow)
    return () => window.removeEventListener('popstate', follow)
  }, [])
  const navigate = useCallback<Navigate>((next, how = 'push') => {
    if (how === 'replace') history.replaceState(null, '', next)
    else if (next !== location.pathname) history.pushState(null, '', next)
    setPath(next)
  }, [])
  return [path, navigate]
}
