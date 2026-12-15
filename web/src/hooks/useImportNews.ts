import { useEffect, useRef } from 'react'
import type { ImportStatus, NotebookView } from '../../../src/shared/api.ts'

/** Sagt nur das Ende eines Imports an, nicht jeden Schritt. */
export function useImportNews(notebook: NotebookView | null, announce: (text: string) => void) {
  const known = useRef<Map<string, ImportStatus> | null>(null)
  useEffect(() => {
    if (!notebook) return
    const versions = notebook.sources.flatMap((source) => source.versions)
    for (const version of versions) {
      const before = known.current?.get(version.id)
      const now = version.import.status
      if (!known.current || before === now) continue
      if (now === 'durchsuchbar') announce(`${version.fileName} ist durchsuchbar.`)
      if (now === 'fehler') announce(`${version.fileName} konnte nicht importiert werden.`)
    }
    known.current = new Map(versions.map((version) => [version.id, version.import.status]))
  }, [notebook, announce])
}
