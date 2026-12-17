import { useEffect, useId, useRef, useState } from 'react'
import type { ConflictView } from '../../../../src/shared/knowledge.ts'
import { type EvidencePassage, type EvidenceRole, evidenceGroups } from '../../lib/knowledge.ts'
import { scrollWithin } from '../../lib/scroll.ts'
import { Icon } from '../Icon.tsx'
import { KindIcon } from '../KindIcon.tsx'
import { useKnowledgeContext } from './context.ts'
import { Excerpt, plainQuote } from './Excerpt.tsx'

const roles: Record<EvidenceRole, string> = {
  ursprünglich: 'Ursprüngliche Aussage',
  konkurrierend: 'Konkurrierende Aussage',
  aussagen: 'Konkurrierende Aussagen',
  auflösung: 'Beleg der Auflösung',
  weitere: 'Weitere unterstützende Belege',
}

/** Belege nach Rolle, darin nach Dokument. Jede Stelle bleibt einzeln wählbar. */
export function EvidenceList({ conflict }: { conflict: ConflictView }) {
  const id = useId()
  return (
    <div className="evidence-roles">
      {evidenceGroups(conflict).map(({ role, passages }) => {
        const documents = [...Map.groupBy(passages, ({ place }) => place.documentTextId)]
        return (
          <section key={role} className="evidence-role" aria-labelledby={`${id}-${role}`}>
            <h5 id={`${id}-${role}`}>{roles[role]}</h5>
            <div className="evidence-cards">
              {documents.map(([textId, places]) => (
                <DocumentCard key={textId} passages={places} />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function DocumentCard({ passages }: { passages: EvidencePassage[] }) {
  const { titleOf } = useKnowledgeContext()
  const [first] = passages
  if (!first) return null
  const several = passages.length > 1
  return (
    <div className="evidence-card">
      {several && (
        <p className="evidence-card-title">
          <KindIcon kind={first.place.kind} />
          <span>{titleOf(first.place)}</span>
          <span className="muted">{passages.length} Stellen</span>
        </p>
      )}
      {passages.map((passage) => (
        <Passage key={passage.key} passage={passage} titled={!several} />
      ))}
    </div>
  )
}

/** Eine Stelle. Ein Klick irgendwo darauf öffnet sie im Original, der Faden beginnt an ihr. */
function Passage({ passage, titled }: { passage: EvidencePassage; titled: boolean }) {
  const { key, place, alsoResolves } = passage
  const { openPlace, activeKey, titleOf } = useKnowledgeContext()
  const [expanded, setExpanded] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const active = activeKey === key

  // Gewählt wird sie auch über den Verweis im Vergleich. Ohne sie im Bild gäbe es keinen Faden.
  useEffect(() => {
    if (active && box.current) scrollWithin(box.current, 'nearest')
  }, [active])

  const page = place.page === null ? null : `Seite ${place.page}`
  return (
    <div
      ref={box}
      className="passage"
      data-active={active || undefined}
      data-thread-start={active || undefined}
    >
      <button
        type="button"
        className="passage-open"
        aria-current={active || undefined}
        onClick={() => openPlace(key, place)}
      >
        {titled && <KindIcon kind={place.kind} />}
        <span className="sr-only">Original öffnen: </span>
        <span className={titled ? 'passage-title' : 'sr-only'}>{titleOf(place)}</span>
        {page && <span className="passage-page">{page}</span>}
        {!titled && !page && <span className="passage-page">Textstelle</span>}
      </button>
      <button
        type="button"
        className="passage-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        Kontext
        <Icon name="down" />
      </button>
      {expanded ? (
        <Excerpt place={place} />
      ) : (
        <p className="passage-quote">„{plainQuote(place)}“</p>
      )}
      {alsoResolves && <p className="muted">Zugleich Beleg der Auflösung</p>}
    </div>
  )
}
