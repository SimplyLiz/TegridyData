import { useEffect, useRef } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import type { KnowledgeView } from '../../../src/shared/knowledge.ts'
import { isOpen, isReconciled } from '../lib/knowledge.ts'

/** Sagt an, wenn eine Fassung fertig erschlossen oder dabei gescheitert ist. */
export function useKnowledgeNews(
  notebook: NotebookView,
  view: KnowledgeView | null,
  announce: (text: string) => void,
) {
  const known = useRef<Map<string, string> | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur ein neuer Wissensstand zählt.
  useEffect(() => {
    if (!view) return
    const before = known.current
    known.current = new Map(view.runs.map((run) => [run.versionId, `${run.step} ${run.status}`]))
    if (!before) return
    for (const run of view.runs) {
      if (before.get(run.versionId) === `${run.step} ${run.status}`) continue
      const version = notebook.sources
        .flatMap((source) => source.versions)
        .find((other) => other.id === run.versionId)
      if (!version) continue
      if (run.status === 'fehler') announce(`Erschließen von ${version.fileName} ist gescheitert.`)
      if (isReconciled(run)) {
        const open = view.conflicts.filter(isOpen).length
        announce(
          `${version.fileName} ist erschlossen. ${open === 1 ? '1 offener Konflikt' : `${open} offene Konflikte`} im Notebook.`,
        )
      }
    }
  }, [view])
}
