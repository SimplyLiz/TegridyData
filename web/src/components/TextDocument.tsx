import { useLayoutEffect, useRef } from 'react'
import type { DocumentTextView } from '../../../src/shared/api.ts'
import { splitAtMark } from '../lib/highlight.ts'
import { scrollToMark } from '../lib/scroll.ts'
import type { Mark } from './Evidence.tsx'
import { Markdown, Marked } from './Markdown.tsx'

interface Props {
  document: DocumentTextView
  mark: Mark | null
}

/** Markdown und DOCX werden gestaltet, TXT steht Zeichen für Zeichen da. */
export function TextDocument({ document, mark }: Props) {
  const pane = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  const { text, kind } = document
  const split = mark && splitAtMark(text, mark.start, mark.end)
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
      {kind === 'md' || kind === 'docx' ? (
        <Markdown
          className="original-text"
          kind={kind}
          below={2}
          parts={
            split
              ? [
                  { text: split.before },
                  { text: split.marked, mark: mark.key },
                  { text: split.after },
                ]
              : [{ text }]
          }
        />
      ) : (
        <div className="original-text">
          {split ? (
            <>
              {split.before}
              <Marked key={mark.key}>{split.marked}</Marked>
              {split.after}
            </>
          ) : (
            text
          )}
        </div>
      )}
    </div>
  )
}
