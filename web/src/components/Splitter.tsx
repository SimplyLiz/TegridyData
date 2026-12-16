import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react'

interface Props {
  label: string
  /** Spalte, deren Breite sich ändert, und die Seite, an der der Griff sitzt. */
  pane: string
  edge: 'rechts' | 'links'
  min: number
  max: number
  onResize: (width: number | null) => void
  onClose: () => void
}

const step = 24

/** Griff zwischen zwei Spalten. Pfeile ändern die Breite, Enter klappt ein, Doppelklick stellt zurück. */
export function Splitter({ label, pane, edge, min, max, onResize, onClose }: Props) {
  const handle = useRef<HTMLHRElement>(null)
  const [width, setWidth] = useState(0)
  const drag = useRef<{ x: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const element = handle.current?.parentElement?.querySelector(`:scope > .${pane}`)
    if (!element) return
    const observer = new ResizeObserver(() =>
      setWidth(Math.round(element.getBoundingClientRect().width)),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [pane])

  const resize = (next: number) => onResize(Math.round(Math.min(max, Math.max(min, next))))
  const onKeyDown = (event: KeyboardEvent) => {
    const wider = edge === 'rechts' ? 'ArrowRight' : 'ArrowLeft'
    const narrower = edge === 'rechts' ? 'ArrowLeft' : 'ArrowRight'
    if (event.key === wider) resize(width + step)
    else if (event.key === narrower) resize(width - step)
    else if (event.key === 'Home') resize(min)
    else if (event.key === 'End') resize(max)
    else if (event.key === 'Enter') onClose()
    else return
    event.preventDefault()
  }
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { x: event.clientX, width }
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return
    const moved = event.clientX - drag.current.x
    resize(drag.current.width + (edge === 'rechts' ? moved : -moved))
  }
  const end = () => {
    drag.current = null
  }

  return (
    <hr
      ref={handle}
      className="splitter"
      data-edge={edge}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={`${width} Pixel`}
      tabIndex={0}
      title="Ziehen ändert die Breite, Doppelklick stellt sie zurück"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(null)}
    />
  )
}
