import { type SetStateAction, useCallback, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { useAnswers } from '../hooks/useAnswers.ts'
import type { Drafts } from '../hooks/useDrafts.ts'
import { useNotebook } from '../hooks/useNotebook.ts'
import { useUploads } from '../hooks/useUploads.ts'
import { Workspace } from './Workspace.tsx'

interface Props {
  initial: NotebookView
  active: boolean
  drafts: Drafts
  onGone: (id: string) => void
}

/**
 * Alles, was zu genau einem Notebook gehört. Jedes hat seinen eigenen Raum, der beim Wechseln
 * bestehen bleibt und nur nichts mehr zeigt: Laufende Antworten und Uploads enden so immer dort,
 * wo sie begonnen haben.
 */
export function Room({ initial, active, drafts, onGone }: Props) {
  const { id } = initial
  const state = useNotebook(
    initial,
    active,
    useCallback(() => onGone(id), [onGone, id]),
  )
  const answers = useAnswers(id, active)
  const uploads = useUploads(id, state.mutate)
  const [news, setNews] = useState('')
  const { set } = drafts
  const setDraft = useCallback((change: SetStateAction<string>) => set(id, change), [set, id])

  if (!active) return null
  return (
    <Workspace
      state={state}
      answers={answers}
      uploads={uploads}
      draft={drafts.byNotebook[id] ?? ''}
      setDraft={setDraft}
      news={news}
      setNews={setNews}
    />
  )
}
