import type { NotebookView } from '../../../src/shared/api.ts'

/** Fassungen, die sich ändern müssen, damit alle neuesten oder gar keine ausgewählt sind. */
export function selectionChange(notebook: NotebookView, selected: boolean): string[] {
  return notebook.sources
    .flatMap((source) => (selected ? source.versions.slice(0, 1) : source.versions))
    .filter((v) => v.import.status === 'durchsuchbar' && v.selected !== selected)
    .map((version) => version.id)
}
