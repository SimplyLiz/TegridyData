import { useId } from 'react'
import type { PlaceView } from '../../../../src/shared/knowledge.ts'
import { KindIcon } from '../KindIcon.tsx'
import { useKnowledgeContext } from './context.ts'

/**
 * Verweis auf eine Stelle. Er öffnet das Original, der Faden beginnt hier. Mit `card` beginnt er
 * stattdessen an der Belegkarte mit diesem Schlüssel.
 */
export function PlaceLink({ place, card }: { place: PlaceView; card?: string }) {
  const own = useId()
  const key = card ?? own
  const { openPlace, activeKey, titleOf } = useKnowledgeContext()
  const active = activeKey === key
  return (
    <button
      type="button"
      className="place-link"
      data-thread-start={(active && !card) || undefined}
      aria-current={active || undefined}
      onClick={() => openPlace(key, place)}
    >
      <KindIcon kind={place.kind} />
      <span>
        <span className="sr-only">Original öffnen: </span>
        {titleOf(place)}
        {place.page !== null && `, Seite ${place.page}`}
      </span>
    </button>
  )
}
