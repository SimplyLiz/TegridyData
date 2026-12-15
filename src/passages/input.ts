/** Was beide Suchwege indexieren: Titel, Überschriftenpfad, Text, wie in Versuch 2 und 3 gemessen. */
export function searchInput(title: string, headings: string[], text: string): string {
  return `${[title, ...headings].join(' > ')}\n\n${text}`
}
