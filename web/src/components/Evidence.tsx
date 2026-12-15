import { useEffect, useRef } from 'react'
import type { CitationView, SourceView } from '../../../src/shared/api.ts'
import type { PlaceView } from '../../../src/shared/knowledge.ts'
import { useDocumentText } from '../hooks/useDocumentText.ts'
import type { NumberedCitation } from '../lib/answer.ts'
import { formatDate, formatDateTime } from '../lib/format.ts'
import { splitAtMark } from '../lib/highlight.ts'
import { titlesOf } from '../lib/title.ts'
import { Icon } from './Icon.tsx'
import { PdfDocument } from './PdfDocument.tsx'
import { TextDocument } from './TextDocument.tsx'

export type Opened =
  | { kind: 'citation'; answerId: string; list: NumberedCitation[]; index: number }
  /** Stelle einer Aussage. `key` gehört zum Verweis, von dem der Faden ausgeht. */
  | { kind: 'place'; key: string; place: PlaceView }
  | { kind: 'document'; textId: string; title: string }

export interface Mark {
  /** Ändert sich mit jedem Beleg, auch innerhalb desselben Dokuments. */
  key: string
  start: number
  end: number
  page: number | null
}

interface Props {
  opened: Opened
  sources: SourceView[]
  onChange: (opened: Opened) => void
  onClose: () => void
  onCollapse: () => void
}

/** Beleg einer Antwort oder einer Aussage. Beide zeigen auf eine wörtliche Stelle. */
function quoteOf(opened: Opened): CitationView | undefined {
  if (opened.kind === 'citation') return opened.list[opened.index]?.citation
  if (opened.kind === 'place') return { id: opened.key, ...opened.place }
  return undefined
}

export function Evidence({ opened, sources, onChange, onClose, onCollapse }: Props) {
  const pane = useRef<HTMLElement>(null)
  const entry = opened.kind === 'citation' ? opened.list[opened.index] : undefined
  const citation = quoteOf(opened)
  const textId = opened.kind === 'document' ? opened.textId : (citation?.documentTextId ?? null)
  const title = opened.kind === 'document' ? opened.title : (citation?.title ?? '')
  const { loaded, retry } = useDocumentText(textId)

  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur beim Öffnen einer anderen Stelle.
  useEffect(() => {
    // Wer im Bereich weiterblättert, behält den Fokus auf der Schaltfläche.
    if (!pane.current?.contains(document.activeElement))
      pane.current?.focus({ preventScroll: true })
  }, [opened])

  const view = loaded.state === 'da' ? loaded.document : null
  const source = sources.find((s) => s.versions.some((v) => v.id === view?.versionId))
  const version = source?.versions.find((v) => v.id === view?.versionId)
  const older = source !== undefined && source.versions[0]?.id !== version?.id
  // Was nicht wortgleich an der Stelle steht, wird nicht markiert.
  const verified =
    view && citation
      ? splitAtMark(view.text, citation.start, citation.end)?.marked === citation.quoted
      : false
  const mark: Mark | null =
    citation && verified
      ? { key: citation.id, start: citation.start, end: citation.end, page: citation.page }
      : null

  const step = (by: number) => {
    if (opened.kind === 'citation') onChange({ ...opened, index: opened.index + by })
  }

  return (
    <section className="evidence" ref={pane} tabIndex={-1} aria-labelledby="evidence-title">
      <header className="pane-head">
        {entry && (
          <span className="chip" data-deleted={textId === null} aria-hidden="true">
            {entry.number}
          </span>
        )}
        <div className="evidence-heading">
          <h2 id="evidence-title">{titlesOf(sources)({ documentTextId: textId, title })}</h2>
          <p className="version-meta">
            {citation?.page != null && `Seite ${citation.page}`}
            {citation?.page != null && version && ', '}
            {version && `Fassung vom ${formatDate(version.createdAt)}`}
          </p>
        </div>
        {opened.kind === 'citation' && opened.list.length > 1 && (
          <div className="stepper">
            <button
              type="button"
              className="icon-button"
              aria-label="Voriger Beleg"
              disabled={opened.index === 0}
              onClick={() => step(-1)}
            >
              <Icon name="left" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Nächster Beleg"
              disabled={opened.index === opened.list.length - 1}
              onClick={() => step(1)}
            >
              <Icon name="right" />
            </button>
          </div>
        )}
        <button
          type="button"
          className="icon-button only-wide"
          aria-label="Original einklappen"
          onClick={onCollapse}
        >
          <Icon name="panelRight" />
        </button>
        <button type="button" className="icon-button" aria-label="Schließen" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>

      {older && (
        <p className="evidence-note">
          Das ist eine frühere Fassung. Die neueste ist vom{' '}
          {formatDateTime(source.versions[0]?.createdAt ?? '')}.
        </p>
      )}
      {view && citation && !verified && (
        <div className="evidence-note" role="alert">
          <p>
            Das Zitat steht nicht an der angegebenen Stelle, deshalb ist nichts markiert. Zitiert
            wurde:
          </p>
          <blockquote>{citation.quoted}</blockquote>
        </div>
      )}

      {textId === null || loaded.state === 'geloescht' ? (
        <div className="pane-scroll deleted">
          {citation && <blockquote className="deleted-quote">{citation.quoted}</blockquote>}
          <p>
            Die Quelle wurde gelöscht.
            {citation && ' Der zitierte Wortlaut ist noch da, das Original nicht mehr.'}
          </p>
        </div>
      ) : loaded.state === 'fehler' ? (
        <div className="pane-scroll deleted">
          <p role="alert">Das Original konnte nicht geladen werden. {loaded.message}</p>
          <button type="button" className="button small" onClick={retry}>
            Erneut laden
          </button>
          {citation && <blockquote className="deleted-quote">{citation.quoted}</blockquote>}
        </div>
      ) : loaded.state === 'laedt' ? (
        <div className="pane-scroll" aria-busy="true" />
      ) : loaded.document.kind === 'pdf' ? (
        <PdfDocument key={loaded.document.id} document={loaded.document} mark={mark} />
      ) : (
        <TextDocument key={loaded.document.id} document={loaded.document} mark={mark} />
      )}
    </section>
  )
}
