/** Das offene Notebook steht in der Adresse: `/n/<id>`. */
export function notebookPath(id: string): string {
  return `/n/${encodeURIComponent(id)}`
}

/** null heißt: Die Adresse nennt kein Notebook. */
export function notebookIdOf(path: string): string | null {
  const raw = /^\/n\/([^/]+)\/?$/.exec(path)?.[1]
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Ein unbekanntes Notebook fällt auf das erste zurück, `missing` ist dann wahr. */
export function resolveNotebook<T extends { id: string }>(
  path: string,
  notebooks: readonly T[],
): { current: T | undefined; missing: boolean } {
  const id = notebookIdOf(path)
  const found = notebooks.find((notebook) => notebook.id === id)
  return { current: found ?? notebooks[0], missing: id !== null && !found }
}
