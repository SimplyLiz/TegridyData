import { useLayoutEffect, useRef } from 'react'
import { splitAtMark } from '../lib/highlight.ts'
import { scrollToMark } from '../lib/scroll.ts'
import type { Mark } from './Evidence.tsx'

export function TextDocument({ text, mark }: { text: string; mark: Mark | null }) {
  const element = useRef<HTMLElement>(null)
  const first = useRef(true)
  const parts = mark && splitAtMark(text, mark.start, mark.end)
  const key = mark?.key

  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur ein anderer Beleg scrollt.
  useLayoutEffect(() => {
    if (element.current) scrollToMark(element.current, first.current)
    first.current = false
  }, [key])

  return (
    <div className="pane-scroll text-document">
      <p className="original-text">
        {parts ? (
          <>
            {parts.before}
            <mark key={key} ref={element} data-testid="mark" data-thread-end>
              {parts.marked}
            </mark>
            {parts.after}
          </>
        ) : (
          text
        )}
      </p>
    </div>
  )
}
