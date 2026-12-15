import { useEffect, useRef } from 'react'
import type { NotebookView } from '../../../../src/shared/api.ts'
import { Icon } from '../Icon.tsx'
import { type CenterView, useKnowledgeContext } from './context.ts'
import { Diff } from './Diff.tsx'
import { Inspector } from './Inspector.tsx'
import { Overview } from './Overview.tsx'
import { Review } from './Review.tsx'

interface Props {
  view: Exclude<CenterView, { kind: 'chat' }>
  backLabel: string
  onBack: () => void
  notebook: NotebookView
  onInclude: (versionId: string) => void
}

const titles: Record<Props['view']['kind'], string> = {
  übersicht: 'Konflikte im Notebook',
  konflikt: 'Konflikt untersuchen',
  diff: 'Änderungen am Wissen',
  entscheidung: 'Entscheidung prüfen',
}

/** Mittlere Spalte, solange es um das Wissen geht und nicht um eine Frage. */
export function KnowledgePane({ view, backLabel, onBack, notebook, onInclude }: Props) {
  const { knowledge, coverage } = useKnowledgeContext()
  const heading = useRef<HTMLHeadingElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const key = JSON.stringify(view)

  // biome-ignore lint/correctness/useExhaustiveDependencies: Nur der Wechsel der Ansicht zählt.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    scroller.current?.scrollTo(0, 0)
  }, [key])

  return (
    <section className="knowledge center" aria-labelledby="knowledge-title">
      <header className="knowledge-head">
        <button type="button" className="button small quiet" onClick={onBack}>
          <Icon name="left" />
          {backLabel}
        </button>
        <h2 id="knowledge-title" ref={heading} tabIndex={-1}>
          {titles[view.kind]}
        </h2>
      </header>
      <div className="pane-scroll" ref={scroller}>
        <div className="knowledge-body">
          {view.kind !== 'übersicht' && coverage.kind === 'fehler' && (
            <p className="coverage coverage-failed" role="alert">
              <span>
                {coverage.message} Der gezeigte Stand kann veraltet sein.{' '}
                <button type="button" className="link" onClick={() => void knowledge.reload()}>
                  Erneut laden
                </button>
              </span>
            </p>
          )}
          {view.kind === 'übersicht' && <Overview />}
          {view.kind === 'konflikt' && <Inspector key={view.id} id={view.id} />}
          {view.kind === 'diff' && (
            <Diff versionId={view.versionId} notebook={notebook} onInclude={onInclude} />
          )}
          {view.kind === 'entscheidung' && <Review key={view.id} id={view.id} />}
        </div>
      </div>
    </section>
  )
}
