import { Fragment } from 'react'
import type { AnswerSegment, AnswerView, CitationView } from '../../../src/shared/api.ts'
import type { AnswerKnowledge } from '../../../src/shared/knowledge.ts'
import {
  excerpt,
  inProgress,
  isStatement,
  numberCitations,
  place,
  VERBATIM_MODEL,
} from '../lib/answer.ts'
import { isOpen } from '../lib/knowledge.ts'
import { CopyAnswer } from './CopyAnswer.tsx'
import { Icon } from './Icon.tsx'
import { KindIcon } from './KindIcon.tsx'
import { ConflictCard, SettledConflicts } from './knowledge/ConflictCard.tsx'
import { coverageText } from './knowledge/Coverage.tsx'
import { useKnowledgeContext } from './knowledge/context.ts'
import { Markdown } from './Markdown.tsx'

interface Props {
  answer: AnswerView
  outdated: AnswerKnowledge['outdated']
  broken: boolean
  stalled: boolean
  busy: boolean
  activeNumber: number | null
  onOpen: (number: number) => void
  onAskAgain: () => void
  onReload: () => void
  onShowSources: () => void
}

export const answerElementId = (answerId: string) => `antwort-${answerId}`

export function Answer(props: Props) {
  const { coverage } = useKnowledgeContext()
  const { answer, broken, busy, activeNumber, onOpen } = props
  const verbatim = answer.model === VERBATIM_MODEL
  const working = inProgress(answer.status)
  const { list, numberOf } = numberCitations(answer)
  const isActive = (citation: CitationView) => numberOf(citation) === activeNumber
  const unsupported = answer.segments.filter(
    (segment) =>
      segment.citations.length === 0 && !segment.invalidCitation && isStatement(segment.text),
  ).length
  const invalid = answer.segments.filter((segment) => segment.invalidCitation).length
  const searched = answer.searchStatus === 'ok' || answer.searchStatus === 'teilweise'
  const conflicts = working ? [] : (answer.knowledge?.conflicts ?? [])
  const open = conflicts.filter(isOpen)
  const settled = conflicts.filter((conflict) => !isOpen(conflict))
  const again = (
    <button type="button" className="button small" disabled={busy} onClick={props.onAskAgain}>
      Erneut fragen
    </button>
  )

  return (
    <article className="answer" id={answerElementId(answer.id)} tabIndex={-1}>
      <h3>{answer.question}</h3>
      {props.outdated === 'beleg' && !working && (
        <div className="notice outdated outdated-proof">
          <p>
            <strong>Diese Antwort ist überholt.</strong> Mindestens eine zitierte Angabe hat seither
            ihren Stand geändert.
          </p>
          {again}
        </div>
      )}

      {answer.searchStatus === 'fehler' && (
        <div className="search-state search-failed">
          <Icon name="warn" />
          <div>
            <p className="search-title">Die Suche ist fehlgeschlagen</p>
            <p>Ob die Quellen etwas dazu enthalten, ist offen.</p>
            {answer.error && <p>{answer.error}</p>}
            {again}
          </div>
        </div>
      )}
      {answer.searchStatus === 'leer' && (
        <div className="search-state search-empty">
          <Icon name="empty" />
          <div>
            <p className="search-title">Es wurde nichts durchsucht</p>
            <p>Keine durchsuchbare Quelle war ausgewählt.</p>
            <button
              type="button"
              className="button small only-narrow"
              onClick={props.onShowSources}
            >
              Quellen auswählen
            </button>
          </div>
        </div>
      )}
      {answer.searchStatus === 'teilweise' && (
        <div className="search-state search-partial">
          <Icon name="partial" />
          <div>
            <p className="search-title">Die Suche lief nur zum Teil</p>
            <p>
              Einer der beiden Suchwege ist ausgefallen, oder ein Teil der Passagen ist noch nicht
              für die Suche vorbereitet. Hier kann Wichtiges fehlen.
            </p>
            {!working && again}
          </div>
        </div>
      )}

      {working && (
        <p className="answer-status" data-busy={!props.stalled}>
          {props.stalled
            ? 'Die Antwort kommt seit Längerem nicht voran. '
            : answer.status === 'wird_geprueft'
              ? 'Belege werden geprüft'
              : 'Antwort wird erzeugt'}
          {props.stalled && (
            <button type="button" className="link" onClick={props.onReload}>
              Stand neu laden
            </button>
          )}
        </p>
      )}
      {broken && (
        <p className="notice notice-error">
          Die Verbindung ist abgebrochen, bevor die Antwort fertig war. Gezeigt wird der letzte
          gespeicherte Stand.
        </p>
      )}
      {searched && !working && answer.segments.length === 0 && answer.status === 'fertig' && (
        <p>
          {answer.searchStatus === 'teilweise'
            ? 'In dem Teil, der durchsucht wurde, steht nichts Passendes.'
            : 'In den ausgewählten Quellen wurde nichts Passendes gefunden.'}
        </p>
      )}
      {searched && verbatim && answer.segments.length > 0 && (
        <p className="model-note">
          Noch ist kein Sprachmodell angeschlossen. Das sind wörtliche Fundstellen, keine
          formulierte Antwort.
        </p>
      )}

      {answer.segments.length > 0 &&
        (verbatim && searched ? (
          <div className="findings">
            {answer.segments.map((segment, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: Segmente sind unveränderlich geordnet.
                key={index}
                className="finding"
                data-invalid={segment.invalidCitation}
                data-active={segment.citations.some(isActive) || undefined}
              >
                <Finding segment={segment} />
                {segment.invalidCitation && <InvalidTag />}
                {segment.citations.map((citation) => (
                  <SourceLink
                    key={citation.id}
                    citation={citation}
                    number={numberOf(citation)}
                    active={numberOf(citation) === activeNumber}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className={working ? 'provisional' : undefined}>
            {working && <p className="provisional-label">Vorläufig, noch ungeprüft</p>}
            <Markdown
              className="answer-text"
              live={working}
              parts={answer.segments.map((segment) => ({
                text: segment.text,
                className: working
                  ? undefined
                  : segmentClass(segment, segment.citations.some(isActive)),
                after: (segment.invalidCitation || segment.citations.length > 0) && (
                  <>
                    {segment.invalidCitation && <InvalidTag />}
                    {segment.citations.map((citation, index) => (
                      <Fragment key={citation.id}>
                        {/* Die Nummern kleben am letzten Wort. Lange Reihen dürfen trotzdem umbrechen. */}
                        {index > 0 && index % 3 === 0 && <wbr />}
                        <Chip
                          citation={citation}
                          number={numberOf(citation)}
                          active={numberOf(citation) === activeNumber}
                          onOpen={onOpen}
                        />
                      </Fragment>
                    ))}
                  </>
                ),
              }))}
            />
          </div>
        ))}

      {open.map((conflict) => (
        <ConflictCard key={conflict.id} conflict={conflict} />
      ))}
      <SettledConflicts conflicts={settled} />

      {!verbatim && list.length > 0 && (
        <ul className="citation-list" aria-label="Belege">
          {list.map(({ number, citation }) => (
            <li key={number}>
              <SourceLink
                citation={citation}
                number={number}
                active={number === activeNumber}
                onOpen={onOpen}
                secondary
              />
            </li>
          ))}
        </ul>
      )}

      {!working && searched && (
        <footer className="answer-foot">
          <p className="answer-status" data-status={answer.status}>
            {answer.status === 'fertig'
              ? list.length > 0
                ? 'Fertig, alle Verweise geprüft'
                : 'Fertig, ohne Belege'
              : `Unvollständig${answer.error && !broken ? `: ${answer.error}` : ''}`}
          </p>
          {(unsupported > 0 || invalid > 0) && !(verbatim && list.length === 0) && (
            <p className="legend">
              {unsupported > 0 && (
                <span>
                  <span className="segment-unsupported">Gepunktet</span>: ohne Beleg
                </span>
              )}
              {invalid > 0 && (
                <span>
                  <span className="segment-invalid">Gewellt</span>: Das Zitat steht so nicht im
                  Original
                </span>
              )}
            </p>
          )}
          {conflicts.length === 0 && list.length > 0 && (
            <p className="answer-status">
              {answer.knowledge
                ? coverage.kind === 'vollständig'
                  ? 'Kein Widerspruch zu diesen Belegen bekannt'
                  : coverageText(coverage)
                : 'Auf Widersprüche wurde nicht geprüft'}
            </p>
          )}
          {answer.segments.length > 0 && <CopyAnswer answer={answer} />}
        </footer>
      )}
      {props.outdated === 'bestand' && !working && (
        <div className="notice outdated">
          <p>Quellen oder Auswahl haben sich seit dieser Antwort geändert.</p>
          {(answer.searchStatus === 'ok' || answer.searchStatus === 'leer') && again}
        </div>
      )}
    </article>
  )
}

function segmentClass(segment: AnswerSegment, active: boolean): string | undefined {
  if (!isStatement(segment.text)) return undefined
  if (segment.invalidCitation) return 'segment-invalid'
  if (segment.citations.length === 0) return 'segment-unsupported'
  return active ? 'segment-active' : undefined
}

function Finding({ segment: { text, citations } }: { segment: AnswerSegment }) {
  const className = citations.length > 0 ? 'verbatim' : 'answer-text'
  const kind = citations[0]?.kind
  if (kind === 'md' || kind === 'docx') {
    return <Markdown className={className} kind={kind} parts={[{ text: text.trim() }]} />
  }
  // Im PDF endet jede Druckzeile mit einem Umbruch, der zum Layout gehört und nicht zum Satz.
  const shown = kind === 'pdf' ? text.trim().replace(/(?<!\n)\n(?!\n)/g, ' ') : text.trim()
  return <p className={className}>{shown}</p>
}

function InvalidTag() {
  return <span className="invalid-tag">Zitat ungültig</span>
}

interface LinkProps {
  citation: CitationView
  number: number
  active: boolean
  onOpen: (number: number) => void
}

function Chip({ citation, number, active, onOpen }: LinkProps) {
  const { titleOf } = useKnowledgeContext()
  const deleted = citation.documentTextId === null
  return (
    <button
      type="button"
      className="chip"
      data-deleted={deleted}
      data-thread-start={active || undefined}
      aria-current={active || undefined}
      aria-label={`Beleg ${number}: ${place(citation, titleOf)}${deleted ? ', Quelle gelöscht' : ''}`}
      title={place(citation, titleOf)}
      onClick={() => onOpen(number)}
    >
      {number}
    </button>
  )
}

function SourceLink(props: LinkProps & { secondary?: boolean }) {
  const { citation, number, active, onOpen, secondary = false } = props
  const { titleOf } = useKnowledgeContext()
  const deleted = citation.documentTextId === null
  return (
    <button
      type="button"
      className="source-link"
      // In formulierten Antworten geht der Faden von der Nummer im Satz aus.
      data-thread-start={(active && !secondary) || undefined}
      aria-current={active || undefined}
      onClick={() => onOpen(number)}
    >
      <span className="chip" data-deleted={deleted} aria-hidden="true">
        {number}
      </span>
      {citation.kind && <KindIcon kind={citation.kind} />}
      <span className="source-link-title">{place(citation, titleOf)}</span>
      {deleted && <span className="muted">gelöscht</span>}
      {/* Mehrere Belege aus einem Dokument unterscheidet nur ihr Wortlaut. */}
      {secondary && <span className="source-link-quote">{excerpt(citation)}</span>}
    </button>
  )
}
