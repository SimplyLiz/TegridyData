import { useEffect, useRef } from 'react'

/**
 * Faden vom angeklickten Beleg zur markierten Stelle. Er läuft unter der Textzeile bis in die
 * Lücke zwischen den Spalten und dort auf die Höhe der Markierung. Nur Schmuck für breite Fenster.
 */
export function Thread() {
  const path = useRef<SVGPathElement>(null)

  useEffect(() => {
    let frame = 0
    let last = ''
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const next = route()
      if (next === last) return
      last = next
      path.current?.setAttribute('d', next)
    }
    // Scrollen, Umbruch, Zoom und Nachladen verschieben beide Enden. Messen ist hier einfacher als lauschen.
    draw()
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <svg className="thread-line" aria-hidden="true">
      <defs>
        <marker
          id="faden-ende"
          viewBox="0 0 8 8"
          refX="4"
          refY="4"
          markerWidth="4"
          markerHeight="4"
        >
          <circle cx="4" cy="4" r="4" />
        </marker>
      </defs>
      <path ref={path} markerStart="url(#faden-ende)" markerEnd="url(#faden-ende)" />
    </svg>
  )
}

function route(): string {
  const from = document.querySelector('.center:not([hidden]) [data-thread-start]')
  const to = document.querySelector('.evidence [data-thread-end]')
  const pane = document.querySelector('.evidence')
  if (!from || !to || !pane) return ''
  const start = from.getBoundingClientRect()
  // Beginnt die Stelle mitten im Satz, endet der Faden am Anfang ihrer zweiten Zeile. Sonst liefe er
  // quer durch den Text davor. Gibt es keine zweite, läuft er darunter entlang.
  const [first, second] = lines(to)
  const end = first && second && second.left < first.left - 1 ? second : first
  if (!end || start.width === 0 || end.width === 0) return ''
  if (!visible(from, start) || !visible(to, end)) return ''
  const gutter = Math.round(pane.getBoundingClientRect().left)
  const y1 = Math.round(start.bottom) + 1.5
  const y2 =
    end === second ? Math.round(end.top + end.height / 2) + 0.5 : Math.round(end.bottom) + 0.5
  if (gutter <= start.right || end.left <= gutter) return ''
  return `M${start.left} ${y1}H${gutter + 0.5}V${y2}H${Math.round(end.left) - 4}`
}

/** Zeilen der Stelle: im PDF je ein Kasten, im Text ein umbrochenes Element. */
function lines(mark: Element): DOMRect[] {
  const boxes = mark.matches('.pdf-mark')
    ? [...(mark.parentElement?.querySelectorAll('.pdf-mark') ?? [])]
    : [mark]
  const rects = boxes.flatMap((box) => [...box.getClientRects()])
  const [first] = rects
  return rects.filter(
    (rect) => rect === first || (first && rect.top > first.top + first.height / 2),
  )
}

function visible(element: Element, rect: DOMRect): boolean {
  const clip = element.closest('.pane-scroll')?.getBoundingClientRect()
  return !clip || (rect.bottom > clip.top && rect.top + rect.height / 2 < clip.bottom)
}
