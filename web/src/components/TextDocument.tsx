import { useLayoutEffect, useMemo, useRef } from 'react'
import type { DocumentTextView } from '../../../src/shared/api.ts'
import { type Block, splitBlocks } from '../lib/blocks.ts'
import { scrollToMark } from '../lib/scroll.ts'
import type { Mark } from './Evidence.tsx'

interface Props {
  document: DocumentTextView
  mark: Mark | null
}

/** Zeigt jedes Zeichen des Dokumenttexts. Überschriften werden nur gestaltet, nie umgeschrieben. */
export function TextDocument({ document, mark }: Props) {
  const pane = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  const { text, kind } = document
  const start = mark?.start ?? 0
  const end = mark?.end ?? 0
  const blocks = useMemo(() => splitBlocks(text, kind, { start, end }), [text, kind, start, end])
  const key = mark?.key

  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur ein anderer Beleg scrollt.
  useLayoutEffect(() => {
    const marks = pane.current?.querySelectorAll('mark')
    const head = marks?.[0]
    if (head) scrollToMark(head, first.current, marks[marks.length - 1])
    first.current = false
  }, [key])

  return (
    <div className="pane-scroll text-document" ref={pane}>
      <div className="original-text">
        {blocks.map((block) =>
          block.level === null ? (
            <Runs key={block.start} block={block} mark={mark} />
          ) : (
            // biome-ignore lint/a11y/useSemanticElements: Ein h-Element bräche die Zeile zusätzlich um.
            <span
              key={block.start}
              className="original-heading"
              data-level={block.level}
              role="heading"
              // Über dem Dokument steht schon die h2 des Bereichs.
              aria-level={Math.min(6, block.level + 2)}
            >
              <Runs block={block} mark={mark} />
            </span>
          ),
        )}
      </div>
    </div>
  )
}

/** Eine Markierung über mehrere Blöcke besteht aus mehreren `mark`, die nahtlos anschließen. */
function Runs({ block, mark }: { block: Block; mark: Mark | null }) {
  let position = block.start
  return block.runs.map((run) => {
    const start = position
    position += run.text.length
    if (!run.marked || !mark) return run.text
    return (
      <mark
        key={mark.key}
        data-testid="mark"
        data-thread-end
        data-continues={start > mark.start || undefined}
        data-continued={position < mark.end || undefined}
      >
        {run.text}
      </mark>
    )
  })
}
