import { useCallback, useRef, useState } from 'react'
import { ApiFailure, api, messageOf } from '../api.ts'
import type { NotebookState } from './useNotebook.ts'

export interface Upload {
  key: number
  file: File
  sourceId: string | undefined
  error: string | null
  /** Bei falschem Typ, Größe oder doppeltem Inhalt hilft Wiederholen nicht. */
  retryable: boolean
}

const finalStatus = new Set([400, 409, 413, 415, 422])

export function useUploads(notebookId: string | null, mutate: NotebookState['mutate']) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const nextKey = useRef(0)

  const run = useCallback(
    async (upload: Upload) => {
      if (!notebookId) return
      const patch = (change: Partial<Upload>) =>
        setUploads((all) => all.map((u) => (u.key === upload.key ? { ...u, ...change } : u)))
      patch({ error: null })
      try {
        await mutate(() => api.upload(notebookId, upload.file, upload.sourceId))
        setUploads((all) => all.filter((u) => u.key !== upload.key))
      } catch (reason) {
        patch({
          error: messageOf(reason),
          retryable: !(reason instanceof ApiFailure && finalStatus.has(reason.status)),
        })
      }
    },
    [notebookId, mutate],
  )

  const add = useCallback(
    async (files: readonly File[], sourceId?: string) => {
      const added = files.map((file): Upload => {
        const supported = /\.(txt|pdf)$/i.test(file.name)
        return {
          key: nextKey.current++,
          file,
          sourceId,
          error: supported ? null : 'Nur TXT- und PDF-Dateien werden unterstützt.',
          retryable: false,
        }
      })
      setUploads((all) => [...all, ...added])
      // Nacheinander, damit die Reihenfolge der Quellen der Auswahl entspricht.
      for (const upload of added) if (!upload.error) await run(upload)
    },
    [run],
  )

  const dismiss = useCallback(
    (key: number) => setUploads((all) => all.filter((upload) => upload.key !== key)),
    [],
  )

  return { uploads, add, retry: run, dismiss }
}
