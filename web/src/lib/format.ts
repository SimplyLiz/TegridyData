import type { ImportStep, ImportView, NotebookView } from '../../../src/shared/api.ts'

const dateFormat = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const dayFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

export function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${dateFormat.format(date)}, ${timeFormat.format(date)} Uhr`
}

/** Kurz genug für die Quellenliste: „heute, 14:30“, „3. Dez., 14:30“, „3. Dez. 2025“. */
export function formatRecent(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const time = timeFormat.format(date)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (date.toDateString() === now.toDateString()) return `heute, ${time}`
  if (date.toDateString() === yesterday.toDateString()) return `gestern, ${time}`
  if (date.getFullYear() !== now.getFullYear()) return dateFormat.format(date)
  return `${dayFormat.format(date)}, ${time}`
}

export const importSteps: readonly { step: ImportStep; label: string }[] = [
  { step: 'registrieren', label: 'Datei registrieren' },
  { step: 'lesen', label: 'Text lesen' },
  { step: 'zerlegen', label: 'In Passagen zerlegen' },
  { step: 'indexieren', label: 'Für die Suche vorbereiten' },
]

export function isImporting(view: ImportView): boolean {
  return view.status === 'wartet' || view.status === 'laeuft'
}

export function hasRunningImport(notebook: NotebookView): boolean {
  return notebook.sources.some((source) => source.versions.some((v) => isImporting(v.import)))
}

export interface SearchScope {
  /** Quellen mit mindestens einer durchsuchten Fassung. */
  sources: number
  total: number
  /** Zusätzlich ausgewählte Fassungen derselben Quellen. */
  extraVersions: number
}

export function searchScope(notebook: NotebookView): SearchScope {
  const searched = notebook.sources.map(
    (source) =>
      source.versions.filter((v) => v.selected && v.import.status === 'durchsuchbar').length,
  )
  const sources = searched.filter((count) => count > 0).length
  return {
    sources,
    total: notebook.sources.length,
    extraVersions: searched.reduce((sum, count) => sum + count, 0) - sources,
  }
}

/** „3 von 5 Quellen“, mit Hinweis, wenn mehrere Fassungen einer Quelle durchsucht werden. */
export function scopeText({ sources, total, extraVersions }: SearchScope): string {
  if (sources === 0) return 'Keine durchsuchbare Quelle ausgewählt'
  const text = `${sources} von ${total} ${total === 1 ? 'Quelle' : 'Quellen'}`
  if (extraVersions === 0) return text
  return `${text}, dazu ${extraVersions === 1 ? '1 weitere Fassung' : `${extraVersions} weitere Fassungen`}`
}

/** Fasst ab drei aufeinanderfolgenden Seiten zusammen: „3, 5–7“. */
export function formatPages(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let last = i
    while (sorted[last + 1] === (sorted[last] ?? 0) + 1) last++
    if (last - i >= 2) parts.push(`${sorted[i]}–${sorted[last]}`)
    else parts.push(...sorted.slice(i, last + 1).map(String))
    i = last + 1
  }
  return parts.join(', ')
}
