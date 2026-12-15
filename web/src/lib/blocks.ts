import type { FileKind } from '../../../src/shared/api.ts'
import { splitAtMark } from './highlight.ts'

export interface Run {
  text: string
  marked: boolean
}

/** Überschriftzeile oder alles dazwischen. Aneinandergehängt ergeben die Läufe wieder den Text. */
export interface Block {
  /** Position im Dokumenttext. */
  start: number
  /** 1 bis 6, sonst null. */
  level: number | null
  runs: Run[]
}

const heading = /^ {0,3}(#{1,6})(?:[ \t]|\r?$)/
const fence = /^ {0,3}(`{3,}|~{3,})/

export function splitBlocks(
  text: string,
  kind: FileKind,
  mark: { start: number; end: number } | null,
): Block[] {
  const range = mark && splitAtMark(text, mark.start, mark.end) ? mark : null
  const runs = (start: number, end: number): Run[] => {
    const from = Math.max(start, Math.min(end, range?.start ?? end))
    const to = Math.max(from, Math.min(end, range?.end ?? end))
    return [
      { text: text.slice(start, from), marked: false },
      { text: text.slice(from, to), marked: true },
      { text: text.slice(to, end), marked: false },
    ].filter((run) => run.text !== '')
  }

  const blocks: Block[] = []
  let bodyStart = 0
  const close = (end: number) => {
    if (end > bodyStart) blocks.push({ start: bodyStart, level: null, runs: runs(bodyStart, end) })
  }
  if (kind === 'md' || kind === 'docx') {
    let openFence: string | null = null
    for (let start = 0; start < text.length; ) {
      const newline = text.indexOf('\n', start)
      const end = newline < 0 ? text.length : newline
      const line = text.slice(start, end)
      // Nur Markdown kennt Codeblöcke, dort ist `# …` ein Kommentar.
      const ticks = kind === 'md' ? fence.exec(line)?.[1] : undefined
      const level = openFence ? undefined : heading.exec(line)?.[1]?.length
      if (openFence) {
        const closes = ticks?.startsWith(openFence) && line.trim() === ticks
        if (closes) openFence = null
      } else if (ticks) {
        openFence = ticks
      } else if (level) {
        close(start)
        blocks.push({ start, level, runs: runs(start, end) })
        // Der Umbruch gehört zum Folgenden, damit er nicht in Überschriftgröße steht.
        bodyStart = end
      }
      start = end + 1
    }
  }
  close(text.length)
  return blocks
}
