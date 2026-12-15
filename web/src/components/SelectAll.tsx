import { useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import type { NotebookState } from '../hooks/useNotebook.ts'
import { selectionChange } from '../lib/selection.ts'

interface Props {
  notebook: NotebookView
  mutate: NotebookState['mutate']
}

/** Wählt die neueste Fassung jeder Quelle. Frühere kommen nie ungefragt dazu. */
export function SelectAll({ notebook, mutate }: Props) {
  const [error, setError] = useState<string | null>(null)
  const missing = selectionChange(notebook, true)
  const chosen = selectionChange(notebook, false)
  const searchable = notebook.sources.some((s) => s.versions[0]?.import.status === 'durchsuchbar')

  const change = async (selected: boolean) => {
    const ids = selected ? missing : chosen
    if (ids.length === 0) return
    setError(null)
    try {
      await mutate(
        async () => {
          let latest = notebook
          for (const id of ids) latest = await api.select(id, selected)
          return latest
        },
        (current) => ({
          ...current,
          sources: current.sources.map((source) => ({
            ...source,
            versions: source.versions.map((v) => (ids.includes(v.id) ? { ...v, selected } : v)),
          })),
        }),
      )
    } catch (reason) {
      setError(messageOf(reason))
    }
  }

  return (
    <div className="select-all">
      <label>
        <input
          type="checkbox"
          ref={(box) => {
            if (box) box.indeterminate = missing.length > 0 && chosen.length > 0
          }}
          checked={searchable && missing.length === 0}
          disabled={!searchable}
          onChange={(event) => void change(event.target.checked)}
        />
        Alle Quellen
      </label>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
