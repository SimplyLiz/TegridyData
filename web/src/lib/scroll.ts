import { flushSync } from 'react-dom'

/*
 * Gescrollt wird nur der nächste scrollbare Container, nie per scrollIntoView: das verschiebt
 * alle Vorfahren mit, auch solche mit overflow: hidden und die Seite selbst. Die Kopfleiste
 * rutschte dabei aus dem Bild.
 */

type Block = 'start' | 'center' | 'nearest'

function scroller(element: Element): Element | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return null
}

/** Scrollt `element` im nächsten scrollbaren Container an die gewünschte Stelle. */
export function scrollWithin(
  element: Element,
  block: Block,
  behavior: ScrollBehavior = 'instant',
  height = element.getBoundingClientRect().height,
): void {
  const pane = scroller(element)
  if (pane === null) return
  const box = element.getBoundingClientRect()
  const view = pane.getBoundingClientRect()
  const offset = box.top - (view.top + pane.clientTop) + pane.scrollTop
  let top: number
  if (block === 'start') top = offset
  else if (block === 'center') top = offset - (pane.clientHeight - height) / 2
  else if (offset < pane.scrollTop) top = offset
  else if (offset + height > pane.scrollTop + pane.clientHeight)
    top = offset + height - pane.clientHeight
  else return
  pane.scrollTo({ top: Math.max(0, top), behavior })
}

/** Beim Öffnen sofort, beim Wechsel im selben Dokument gleitend, damit der Weg erkennbar ist. */
export function scrollToMark(element: Element, instant: boolean, last = element): void {
  const still = instant || matchMedia('(prefers-reduced-motion: reduce)').matches
  const pane = scroller(element)
  // Lange Markierungen am Anfang zeigen statt in der Mitte.
  const height = last.getBoundingClientRect().bottom - element.getBoundingClientRect().top
  const tall = pane !== null && height > pane.clientHeight * 0.6
  scrollWithin(element, tall ? 'start' : 'center', still ? 'instant' : 'smooth')
}

/** Ein Wechsel der Spalten gleitet, statt das Layout auf einen Schlag umzustellen. */
export function withLayoutTransition(update: () => void): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (still || !document.startViewTransition) {
    update()
    return
  }
  document.startViewTransition(() => flushSync(update))
}
