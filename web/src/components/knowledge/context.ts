import { createContext, useContext } from 'react'
import type { PlaceView } from '../../../../src/shared/knowledge.ts'
import type { KnowledgeState } from '../../hooks/useKnowledge.ts'
import type { Coverage } from '../../lib/knowledge.ts'
import type { TitleOf } from '../../lib/title.ts'

/** Was in der mittleren Spalte steht. */
export type CenterView =
  | { kind: 'chat' }
  | { kind: 'übersicht' }
  | { kind: 'konflikt'; id: string }
  | { kind: 'diff'; versionId: string }
  | { kind: 'entscheidung'; id: string }

export interface KnowledgeContextValue {
  notebookId: string
  knowledge: KnowledgeState
  coverage: Coverage
  /** Titel der Fassung, in der eine Stelle steht. */
  titleOf: TitleOf
  show: (view: CenterView) => void
  showAnswer: (chatId: string, answerId: string) => void
  openPlace: (key: string, place: PlaceView) => void
  /** Verweis, von dem der Faden zum Original gerade ausgeht. */
  activeKey: string | null
}

const Context = createContext<KnowledgeContextValue | null>(null)

export const KnowledgeProvider = Context.Provider

export function useKnowledgeContext(): KnowledgeContextValue {
  const value = useContext(Context)
  if (!value) throw new Error('KnowledgeProvider fehlt')
  return value
}
