import { useId } from 'react'
import type { PlaceView } from '../../../../src/shared/knowledge.ts'
import { displayTitle } from '../../lib/title.ts'
import { KindIcon } from '../KindIcon.tsx'
import { useKnowledgeContext } from './context.ts'

/** Verweis auf eine Stelle. Er öffnet das Original, der Faden beginnt hier. */
export function PlaceLink({ place }: { place: PlaceView }) {
  const key = useId()
  const { openPlace, activeKey } = useKnowledgeContext()
  const active = activeKey === key
  return (
    <button
      type="button"
      className="place-link"
      data-thread-start={active || undefined}
      aria-current={active || undefined}
      onClick={() => openPlace(key, place)}
    >
      <KindIcon kind={place.kind} />
      <span>
        <span className="sr-only">Original öffnen: </span>
        {displayTitle(place.title)}
        {place.page !== null && `, Seite ${place.page}`}
      </span>
    </button>
  )
}
