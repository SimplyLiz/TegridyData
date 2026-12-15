/** Notebook und Chat stehen in der Adresse: `/n/<id>/c/<id>`. */
export function notebookPath(id: string): string {
  return `/n/${encodeURIComponent(id)}`
}

export function chatPath(notebookId: string, chatId: string): string {
  return `${notebookPath(notebookId)}/c/${encodeURIComponent(chatId)}`
}

const pattern = /^\/n\/([^/]+)(?:\/c\/([^/]+))?\/?$/

/** null heißt: Die Adresse nennt kein Notebook. */
export function notebookIdOf(path: string): string | null {
  return decoded(pattern.exec(path)?.[1])
}

/** null heißt: Die Adresse nennt keinen Chat. */
export function chatIdOf(path: string): string | null {
  return decoded(pattern.exec(path)?.[2])
}

function decoded(raw: string | undefined): string | null {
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
