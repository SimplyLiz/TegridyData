import type { AnswerSegment, AnswerView, CitationView } from '../../../src/shared/api.ts'
import {
  excerpt,
  inProgress,
  isStatement,
  numberCitations,
  place,
  VERBATIM_MODEL,
} from '../lib/answer.ts'
import { CopyAnswer } from './CopyAnswer.tsx'
import { Icon } from './Icon.tsx'
import { Markdown } from './Markdown.tsx'

interface Props {
  answer: AnswerView
  outdated: boolean
  broken: boolean
  stalled: boolean
  busy: boolean
  activeNumber: number | null
  onOpen: (number: number) => void
  onAskAgain: () => void
  onReload: () => void
  onShowSources: () => void
}

export function Answer(props: Props) {
  const { answer, broken, busy, activeNumber, onOpen } = props
  const verbatim = answer.model === VERBATIM_MODEL
  const working = inProgress(answer.status)
  const { list, numberOf } = numberCitations(answer)
  const unsupported = answer.segments.filter(
    (segment) =>
      segment.citations.length === 0 && !segment.invalidCitation && isStatement(segment.text),
  ).length
  const invalid = answer.segments.filter((segment) => segment.invalidCitation).length
  const searched = answer.searchStatus === 'ok' || answer.searchStatus === 'teilweise'
  const again = (
    <button type="button" className="button small" disabled={busy} onClick={props.onAskAgain}>
      Erneut fragen
    </button>
  )

  return (
    <article className="answer">
      <h3>{answer.question}</h3>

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
              // biome-ignore lint/suspicious/noArrayIndexKey: Segmente sind unveränderlich geordnet.
              <div key={index} className="finding" data-invalid={segment.invalidCitation}>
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
                className:
                  working || !isStatement(segment.text)
                    ? undefined
                    : segment.invalidCitation
                      ? 'segment-invalid'
                      : segment.citations.length === 0
                        ? 'segment-unsupported'
                        : undefined,
                after: (segment.invalidCitation || segment.citations.length > 0) && (
                  <>
                    {segment.invalidCitation && <InvalidTag />}
                    {segment.citations.map((citation) => (
                      <Chip
                        key={citation.id}
                        citation={citation}
                        number={numberOf(citation)}
                        active={numberOf(citation) === activeNumber}
                        onOpen={onOpen}
                      />
                    ))}
                  </>
                ),
              }))}
            />
          </div>
        ))}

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
          {answer.segments.length > 0 && <CopyAnswer answer={answer} />}
        </footer>
      )}
      {props.outdated && !working && (
        <div className="notice outdated">
          <p>Quellen oder Auswahl haben sich seit dieser Antwort geändert.</p>
          {(answer.searchStatus === 'ok' || answer.searchStatus === 'leer') && again}
        </div>
      )}
    </article>
  )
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
  const deleted = citation.documentTextId === null
  return (
    <button
      type="button"
      className="chip"
      data-deleted={deleted}
      data-thread-start={active || undefined}
      aria-current={active || undefined}
      aria-label={`Beleg ${number}: ${place(citation)}${deleted ? ', Quelle gelöscht' : ''}`}
      title={place(citation)}
      onClick={() => onOpen(number)}
    >
      {number}
    </button>
  )
}

function SourceLink(props: LinkProps & { secondary?: boolean }) {
  const { citation, number, active, onOpen, secondary = false } = props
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
      <span className="source-link-title">{place(citation)}</span>
      {deleted && <span className="muted">gelöscht</span>}
      {/* Mehrere Belege aus einem Dokument unterscheidet nur ihr Wortlaut. */}
      {secondary && <span className="source-link-quote">{excerpt(citation)}</span>}
    </button>
  )
}
