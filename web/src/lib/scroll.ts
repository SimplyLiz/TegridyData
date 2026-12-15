/** Beim Öffnen sofort, beim Wechsel im selben Dokument gleitend, damit der Weg erkennbar ist. */
export function scrollToMark(element: Element, instant: boolean): void {
  const still = instant || matchMedia('(prefers-reduced-motion: reduce)').matches
  const pane = element.closest('.pane-scroll')
  // Lange Markierungen am Anfang zeigen statt in der Mitte.
  const tall = pane !== null && element.getBoundingClientRect().height > pane.clientHeight * 0.6
  element.scrollIntoView({
    block: tall ? 'start' : 'center',
    inline: 'nearest',
    behavior: still ? 'instant' : 'smooth',
  })
}
