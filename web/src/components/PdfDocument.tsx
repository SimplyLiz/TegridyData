import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DocumentTextView, PageSize } from '../../../src/shared/api.ts'
import { api } from '../api.ts'
import { type MarkRect, markRects } from '../lib/highlight.ts'
import type { PDFDocumentProxy } from '../lib/pdf.ts'
import { scrollToMark } from '../lib/scroll.ts'
import type { Mark } from './Evidence.tsx'
import { Icon } from './Icon.tsx'

type PdfModule = typeof import('../lib/pdf.ts')

const zooms = [1, 1.5, 2, 3]

export function PdfDocument({ document, mark }: { document: DocumentTextView; mark: Mark | null }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<{ module: PdfModule; proxy: PDFDocumentProxy } | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState(0)
  const first = useRef(true)
  const width = useWidth(scroller)

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt löst das erneute Laden aus.
  useEffect(() => {
    let destroy = () => {}
    let stale = false
    setError(false)
    import('../lib/pdf.ts')
      .then(async (module) => {
        if (stale) return
        const task = module.openPdf(api.originalUrl(document.versionId))
        destroy = () => void task.destroy()
        const proxy = await task.promise
        if (!stale) setPdf({ module, proxy })
      })
      .catch(() => {
        if (!stale) setError(true)
      })
    return () => {
      stale = true
      setPdf(null)
      destroy()
    }
  }, [document.versionId, attempt])

  const rects = useMemo(
    () => (mark ? markRects(document.boxes, mark.start, mark.end) : []),
    [document.boxes, mark?.start, mark?.end, mark],
  )
  const firstRect = rects[0]
  const texts = useMemo(() => pageTexts(document), [document])

  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur ein anderer Beleg oder Zoom scrollt.
  useLayoutEffect(() => {
    if (!mark || width === 0) return
    const target =
      scroller.current?.querySelector('[data-thread-end]') ??
      scroller.current?.querySelector(`[data-page="${mark.page}"]`)
    if (target) scrollToMark(target, first.current)
    first.current = false
  }, [mark?.key, zoom, width === 0])

  const factor = zooms[zoom] ?? 1
  const pageWidth = width * factor

  return (
    <>
      {mark && rects.length === 0 && (
        <p className="evidence-note">
          Auf der Seite fehlen Positionsangaben, die Stelle lässt sich nicht markieren.
        </p>
      )}
      {error && (
        <div className="evidence-note" role="alert">
          <p>Die PDF-Seiten können nicht angezeigt werden.</p>
          <button type="button" className="button small" onClick={() => setAttempt((n) => n + 1)}>
            Erneut laden
          </button>
        </div>
      )}
      <div className="pane-scroll pdf-document" ref={scroller}>
        {document.pages.map((size, index) => {
          const page = index + 1
          return (
            <PdfPage
              // biome-ignore lint/suspicious/noArrayIndexKey: Seiten haben eine feste Reihenfolge.
              key={index}
              page={page}
              count={document.pages.length}
              size={size}
              width={pageWidth}
              pdf={pdf}
              text={texts[index] ?? ''}
              rects={rects.filter((rect) => rect.page === page)}
              firstRect={firstRect}
              markKey={mark?.key}
            />
          )
        })}
      </div>
      <div className="zoom">
        <button
          type="button"
          className="icon-button"
          aria-label="Verkleinern"
          disabled={zoom === 0}
          onClick={() => setZoom(zoom - 1)}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Vergrößern"
          disabled={zoom === zooms.length - 1}
          onClick={() => setZoom(zoom + 1)}
        >
          <Icon name="plus" />
        </button>
      </div>
    </>
  )
}

interface PageProps {
  page: number
  count: number
  size: PageSize
  width: number
  pdf: { module: PdfModule; proxy: PDFDocumentProxy } | null
  text: string
  rects: MarkRect[]
  firstRect: MarkRect | undefined
  markKey: string | undefined
}

function PdfPage(props: PageProps) {
  const { page, count, size, width, pdf, text, rects, firstRect, markKey } = props
  const frame = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!frame.current) return
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry?.isIntersecting ?? false),
      { root: frame.current.closest('.pane-scroll'), rootMargin: '100% 0px' },
    )
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!near) host.current?.replaceChildren()
  }, [near])

  useEffect(() => {
    if (!pdf || !near || width === 0) return
    let stale = false
    let cancel = () => {}
    // Beim Ziehen am Fensterrand nicht jede Zwischengröße zeichnen.
    const timer = setTimeout(
      () => {
        const job = pdf.module.renderPage(pdf.proxy, page, width)
        cancel = job.cancel
        job.canvas.then(
          (canvas) => {
            if (stale) return
            setFailed(false)
            host.current?.replaceChildren(canvas)
          },
          () => {
            if (!stale) setFailed(true)
          },
        )
      },
      host.current?.firstChild ? 120 : 0,
    )
    return () => {
      stale = true
      clearTimeout(timer)
      cancel()
    }
  }, [pdf, near, width, page])

  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`

  return (
    <div
      ref={frame}
      className="pdf-page"
      data-page={page}
      style={{ width, aspectRatio: `${size.width} / ${size.height}` }}
    >
      <div ref={host} className="pdf-canvas" aria-hidden="true" />
      <div className="sr-only">
        <h3>
          Seite {page} von {count}
        </h3>
        <p>{text}</p>
      </div>
      {failed && <p className="pdf-failed">Seite {page} kann nicht angezeigt werden.</p>}
      {rects.map((rect, index) => (
        <span
          key={`${markKey}-${rect.x}-${rect.y}`}
          className="pdf-mark"
          data-testid="mark"
          data-thread-end={rect === firstRect || undefined}
          style={{
            left: percent(rect.x, size.width),
            top: percent(rect.y, size.height),
            width: percent(rect.width, size.width),
            height: percent(rect.height, size.height),
            animationDelay: `${Math.min(index * 90, 450)}ms`,
          }}
        />
      ))}
    </div>
  )
}

/** Text je Seite für Vorleseprogramme, die Zeichenfläche selbst ist stumm. */
function pageTexts(document: DocumentTextView): string[] {
  const ranges = new Map<number, { start: number; end: number }>()
  for (const { page, start, end } of document.boxes) {
    const range = ranges.get(page)
    if (range) range.end = end
    else ranges.set(page, { start, end })
  }
  return document.pages.map((_, index) => {
    const range = ranges.get(index + 1)
    return range ? document.text.slice(range.start, range.end) : ''
  })
}

function useWidth(element: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!element.current) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [element])
  return width
}
