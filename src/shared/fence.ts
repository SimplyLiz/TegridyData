// Ein Codezaun mit Backticks darf dahinter keine weiteren haben, sonst ist es Code in der Zeile.
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/

/** Nimmt die Zeilen eines Markdown-Texts der Reihe nach und sagt, ob sie zu einem Codeblock gehören. */
export function codeBlockScanner(): (line: string) => boolean {
  let open: string | null = null
  return (line) => {
    const marks = FENCE.exec(line)?.[1]
    if (open === null) {
      open = marks ?? null
      return open !== null
    }
    if (marks?.startsWith(open) && line.trim() === marks) open = null
    return true
  }
}
