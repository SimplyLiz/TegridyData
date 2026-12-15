/**
 * Der Server kennt als Titel nur den Dateinamen ohne Endung. Laufnummern und Unterstriche aus der
 * Ablage gehören nicht in einen Titel: „03_Vorstandsbeschluss_BR-041“ wird „Vorstandsbeschluss BR-041“.
 */
export function displayTitle(title: string): string {
  const spaced = title.replace(/_+/g, ' ').trim()
  if (spaced === title) return title
  return spaced.replace(/^\d{1,3}\s+(?=\S)/, '') || title
}
