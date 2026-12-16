import type { PlaceView } from '../../../../src/shared/knowledge.ts'
import { useDocumentText } from '../../hooks/useDocumentText.ts'
import { excerptAround } from '../../lib/knowledge.ts'

/** Umbrüche im PDF gehören zum Layout, Rauten und Sternchen zur Auszeichnung. Leerzeilen kosten hier nur Platz. */
const readable = (text: string, kind: PlaceView['kind']) => {
  const plain =
    kind === 'md' || kind === 'docx' ? text.replace(/^#{1,6}\s+/gm, '').replace(/\*\*/g, '') : text
  const lines = kind === 'pdf' ? plain.replace(/(?<!\n)\n(?!\n)/g, ' ') : plain
  return lines.replace(/\n{2,}/g, '\n')
}

/** Nur der belegte Wortlaut in einer Zeile, ohne das Original zu laden. */
export const plainQuote = ({ quoted, kind }: PlaceView) =>
  readable(quoted, kind).replace(/\s+/g, ' ').trim()

/** Stelle im Zusammenhang, aus dem Original geladen. Ohne Original bleibt der festgehaltene Wortlaut. */
export function Excerpt({ place }: { place: PlaceView }) {
  const { loaded, retry } = useDocumentText(place.documentTextId)
  const around = loaded.state === 'da' ? excerptAround(loaded.document.text, place) : null
  return (
    <div className="excerpt" aria-busy={loaded.state === 'laedt'}>
      <blockquote className="original-quote">
        {around ? (
          <>
            {readable(around.before, place.kind)}
            <mark>{readable(around.marked, place.kind)}</mark>
            {readable(around.after, place.kind)}
          </>
        ) : (
          readable(place.quoted, place.kind)
        )}
      </blockquote>
      {loaded.state === 'geloescht' && (
        <p className="claim-note">Die Quelle wurde gelöscht. Der Wortlaut ist noch da.</p>
      )}
      {loaded.state === 'fehler' && (
        <p className="claim-note" role="alert">
          Der Zusammenhang konnte nicht geladen werden.{' '}
          <button type="button" className="link" onClick={retry}>
            Erneut laden
          </button>
        </p>
      )}
      {loaded.state === 'da' && !around && (
        <p className="claim-note">Der Wortlaut steht nicht mehr an der angegebenen Stelle.</p>
      )}
    </div>
  )
}
