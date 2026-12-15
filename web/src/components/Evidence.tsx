import { useEffect, useRef, useState } from 'react'
import type { DocumentTextView, SourceView } from '../../../src/shared/api.ts'
import { ApiFailure, api, messageOf } from '../api.ts'
import type { NumberedCitation } from '../lib/answer.ts'
import { formatDate, formatDateTime } from '../lib/format.ts'
import { splitAtMark } from '../lib/highlight.ts'
import { Icon } from './Icon.tsx'
import { PdfDocument } from './PdfDocument.tsx'
import { TextDocument } from './TextDocument.tsx'

export type Opened =
  | { kind: 'citation'; answerId: string; list: NumberedCitation[]; index: number }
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
}

type Loaded =
  | { state: 'laedt' }
  | { state: 'da'; document: DocumentTextView }
  | { state: 'geloescht' }
  | { state: 'fehler'; message: string }

export function Evidence({ opened, sources, onChange, onClose }: Props) {
  const pane = useRef<HTMLElement>(null)
  const entry = opened.kind === 'citation' ? opened.list[opened.index] : undefined
  const citation = entry?.citation
  const textId = opened.kind === 'citation' ? (citation?.documentTextId ?? null) : opened.textId
  const title = opened.kind === 'citation' ? (citation?.title ?? '') : opened.title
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
          <h2 id="evidence-title">{title}</h2>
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
        <TextDocument key={loaded.document.id} text={loaded.document.text} mark={mark} />
      )}
    </section>
  )
}

/** Texte sind unveränderlich und dürfen deshalb im Speicher bleiben. */
const maxCached = 8

function useDocumentText(textId: string | null): { loaded: Loaded; retry: () => void } {
  const cache = useRef(new Map<string, DocumentTextView>())
  const [result, setResult] = useState<{ textId: string; loaded: Loaded } | null>(null)
  const [attempt, setAttempt] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt löst das erneute Laden aus.
  useEffect(() => {
    if (textId === null) return
    const known = cache.current.get(textId)
    if (known) {
      setResult({ textId, loaded: { state: 'da', document: known } })
      return
    }
    setResult({ textId, loaded: { state: 'laedt' } })
    const abort = new AbortController()
    api.text(textId, abort.signal).then(
      (document) => {
        if (abort.signal.aborted) return
        const oldest = cache.current.keys().next().value
        if (cache.current.size >= maxCached && oldest) cache.current.delete(oldest)
        cache.current.set(textId, document)
        setResult({ textId, loaded: { state: 'da', document } })
      },
      (reason) => {
        if (abort.signal.aborted) return
        const gone = reason instanceof ApiFailure && reason.status === 404
        setResult({
          textId,
          loaded: gone ? { state: 'geloescht' } : { state: 'fehler', message: messageOf(reason) },
        })
      },
    )
    return () => abort.abort()
  }, [textId, attempt])

  return {
    // Direkt nach einem Wechsel gehört das Ergebnis noch zum vorigen Text.
    loaded: result && result.textId === textId ? result.loaded : { state: 'laedt' },
    retry: () => setAttempt((n) => n + 1),
  }
}
