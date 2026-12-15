import type { ImportStep, ImportView, NotebookView } from '../../../src/shared/api.ts'

const dateFormat = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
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

export function searchableSelected(notebook: NotebookView): number {
  return notebook.sources
    .flatMap((source) => source.versions)
    .filter((version) => version.selected && version.import.status === 'durchsuchbar').length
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
