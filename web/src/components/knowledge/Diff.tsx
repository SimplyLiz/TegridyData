import type { NotebookView } from '../../../../src/shared/api.ts'
import type {
  ClaimView,
  DiffEntry,
  DiffKind,
  KnowledgeDiffView,
} from '../../../../src/shared/knowledge.ts'
import { useDiff } from '../../hooks/useDiff.ts'
import { formatDateTime } from '../../lib/format.ts'
import {
  formatValue,
  isReconciled,
  isRunning,
  outranked,
  samePeriod,
  sortDiff,
} from '../../lib/knowledge.ts'
import { displayTitle } from '../../lib/title.ts'
import { Icon } from '../Icon.tsx'
import { ClaimFacts, ClaimNotes } from './ClaimFigure.tsx'
import { topicOf } from './ConflictCard.tsx'
import { useKnowledgeContext } from './context.ts'
import { PlaceLink } from './PlaceLink.tsx'

interface Props {
  versionId: string
  notebook: NotebookView
  onInclude: (versionId: string) => void
}

/** Was eine Fassung am Wissen ändert. */
export function Diff({ versionId, notebook, onInclude }: Props) {
  const { knowledge } = useKnowledgeContext()
  const { loaded, retry } = useDiff(versionId, knowledge.view)
  const source = notebook.sources.find((s) => s.versions.some((v) => v.id === versionId))
  const index = source?.versions.findIndex((v) => v.id === versionId) ?? -1
  const version = source?.versions[index]
  const earlier = source?.versions[index + 1]

  if (loaded.state === 'geloescht' || !source || !version)
    return (
      <div className="knowledge-empty">
        <p className="lead">Diese Fassung gibt es nicht mehr.</p>
        <p>Die Quelle wurde gelöscht. Was sie am Wissen geändert hatte, lässt sich nicht zeigen.</p>
      </div>
    )
  return (
    <>
      <div className="knowledge-title">
        <h3>{displayTitle(source.title)}</h3>
        <p className="muted">
          {version.fileName}, hinzugefügt {formatDateTime(version.createdAt)}
        </p>
      </div>
      {loaded.state === 'laedt' && (
        <p className="coverage" aria-busy="true">
          Änderungen werden geladen …
        </p>
      )}
      {loaded.state === 'fehler' && (
        <div className="coverage coverage-failed" role="alert">
          <Icon name="warn" />
          <div>
            <p className="search-title">Die Änderungen konnten nicht geladen werden</p>
            <p>{loaded.message} Ob sich am Wissen etwas geändert hat, ist offen.</p>
            <button type="button" className="button small" onClick={retry}>
              Erneut laden
            </button>
          </div>
        </div>
      )}
      {loaded.state === 'da' && (
        <Entries
          diff={loaded.diff}
          earlier={earlier && !earlier.selected ? () => onInclude(earlier.id) : null}
        />
      )}
    </>
  )
}

function Entries({ diff, earlier }: { diff: KnowledgeDiffView; earlier: (() => void) | null }) {
  const { knowledge, showAnswer } = useKnowledgeContext()
  const { changes, confirmed } = sortDiff(diff.entries)
  const { run } = diff
  const done = isReconciled(run ?? undefined)
  const otherPeriod = changes.some((entry) => entry.kind === 'geändert' && !sameTime(entry))
  return (
    <>
      {!done && (
        <div className="coverage coverage-partial">
          <Icon name={run ? 'partial' : 'empty'} />
          <div>
            <p className="search-title">
              {run && isRunning(run)
                ? `Vorläufig, das Wissen wird noch erschlossen: ${run.done} von ${run.total}`
                : run?.status === 'fehler'
                  ? 'Unvollständig, das Erschließen ist gescheitert'
                  : 'Für diese Fassung wurde noch kein Wissen erschlossen'}
            </p>
            <p>
              {run?.status === 'fehler' && run.error ? `${run.error} ` : ''}
              {run
                ? 'Es können Änderungen dazukommen.'
                : 'Ob sie etwas ändert, ist deshalb unbekannt.'}
            </p>
            {run?.status === 'fehler' && run.retryable && (
              <button
                type="button"
                className="button small"
                onClick={() => void knowledge.retry(diff.versionId).catch(() => knowledge.reload())}
              >
                Erneut versuchen
              </button>
            )}
          </div>
        </div>
      )}
      {done && changes.length === 0 && (
        <div className="knowledge-empty">
          <p className="lead">Am Wissen hat sich nichts geändert.</p>
          <p>
            {confirmed.length > 0
              ? `Diese Fassung wurde vollständig abgeglichen. Sie enthält dieselben Angaben wie bisher, ${confirmed.length === 1 ? 'eine wurde' : `${confirmed.length} wurden`} bestätigt.`
              : 'Diese Fassung wurde vollständig abgeglichen und enthält keine neuen oder geänderten Angaben.'}
          </p>
        </div>
      )}
      {changes.length > 0 && (
        <ul className="diff">
          {changes.map((entry) => (
            <Entry key={`${entry.kind}-${entry.before?.id}-${entry.after?.id}`} entry={entry} />
          ))}
        </ul>
      )}
      {otherPeriod && earlier && (
        <div className="coverage coverage-unknown">
          <Icon name="clock" />
          <div>
            <p className="search-title">Die frühere Fassung ist abgewählt</p>
            <p>
              Für Fragen zu ihrem Zeitraum kannst du sie zusammen mit der neuen durchsuchen lassen.
            </p>
            <button type="button" className="button small" onClick={earlier}>
              Frühere Fassung mit durchsuchen
            </button>
          </div>
        </div>
      )}
      {diff.affectedAnswers.length > 0 && (
        <section className="knowledge-section">
          <h4>Frühere Antworten prüfen</h4>
          <p className="muted">Sie zitieren Angaben, deren Stand sich geändert hat.</p>
          <ul className="affected">
            {diff.affectedAnswers.map((answer) => (
              <li key={answer.answerId}>
                <button
                  type="button"
                  className="link"
                  onClick={() => showAnswer(answer.chatId, answer.answerId)}
                >
                  {answer.question}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {confirmed.length > 0 && (
        <details className="past">
          <summary>Unverändert bestätigt ({confirmed.length})</summary>
          <ul className="rows">
            {confirmed.map(({ after, before }) => {
              const claim = after ?? before
              return (
                claim && (
                  <li key={claim.id}>
                    <div>
                      <p className="claim-head">
                        <span>
                          {claim.subject}, {claim.attribute}
                        </span>
                        <strong>{formatValue(claim)}</strong>
                      </p>
                      <p className="muted">{claim.period ?? 'Zeitraum nicht genannt'}</p>
                      <PlaceLink place={claim.place} />
                    </div>
                  </li>
                )
              )
            })}
          </ul>
        </details>
      )}
    </>
  )
}

const sameTime = ({ before, after }: DiffEntry) => !before || !after || samePeriod(before, after)

const labels: Record<DiffKind, string> = {
  neu: 'Neue Angabe',
  geändert: 'Geändert',
  entfallen: 'Entfallen',
  'nicht erneut gefunden': 'Nicht erneut gefunden',
  bestätigt: 'Bestätigt',
  widerspricht: 'Neuer Widerspruch',
  'löst ab': 'Abgelöst',
  klärt: 'Konflikt aufgelöst',
}

function Entry({ entry }: { entry: DiffEntry }) {
  const { show } = useKnowledgeContext()
  const { kind, conflict } = entry
  const lost = conflict && outranked(conflict)
  // Bei einem Konflikt entscheidet er selbst, welcher Wert überholt ist.
  const before = lost ?? (conflict ? conflict.claims[0] : entry.before)
  const after = conflict
    ? (conflict.claims.find((claim) => claim.id !== before?.id) ?? null)
    : entry.after
  const topic = conflict ? topicOf(conflict) : topicOfClaim(after ?? before)
  const period = kind === 'geändert' && !sameTime(entry)
  const struck = lost !== null || (kind === 'geändert' && !period) || kind === 'entfallen'
  return (
    <li className="diff-entry" data-kind={kind}>
      <header>
        <span className="diff-kind">
          {(kind === 'klärt' || kind === 'löst ab') && <Icon name="check" />}
          {kind === 'widerspricht' && <Icon name="conflict" />}
          {period ? 'Geändert, anderer Zeitraum' : labels[kind]}
        </span>
        <h4>{topic}</h4>
      </header>
      <div className="diff-values">
        {before && <Side claim={before} struck={struck} label="Bisher" />}
        {after && <Side claim={after} struck={false} label={before ? 'Jetzt' : null} />}
      </div>
      {period && (
        <p className="diff-remark">
          Die beiden Angaben gelten für verschiedene Zeiträume. Die neue widerlegt die bisherige für
          deren Zeitraum nicht.
        </p>
      )}
      {kind === 'nicht erneut gefunden' && (
        <p className="diff-remark">
          Die Angabe wurde in der neuen Fassung nicht wiedergefunden. Ob sie dort fehlt, zeigt nur
          ein Blick ins Original.
        </p>
      )}
      {conflict && (
        <div className="diff-conflict">
          {conflict.evidence.map((place) => (
            <p key={`${place.documentTextId}-${place.start}`}>
              <span className="muted">Geklärt durch</span> <PlaceLink place={place} />
            </p>
          ))}
          <button
            type="button"
            className="link"
            onClick={() => show({ kind: 'konflikt', id: conflict.id })}
          >
            {lost ? 'Auflösung ansehen' : 'Konflikt untersuchen'}
          </button>
        </div>
      )}
    </li>
  )
}

const topicOfClaim = (claim: ClaimView | null) =>
  claim ? `${claim.subject}, ${claim.attribute}` : ''

function Side(props: { claim: ClaimView; struck: boolean; label: string | null }) {
  const { claim, struck, label } = props
  const value = formatValue(claim)
  const long = value.length > 14 || undefined
  return (
    <div className="diff-side">
      {label && <p className="figure-label">{label}</p>}
      <p className="figure-value" data-long={long}>
        {struck ? <s>{value}</s> : value}
      </p>
      {claim.basis && <p className="figure-basis">{claim.basis}</p>}
      <ClaimFacts claim={claim} />
      <ClaimNotes claim={{ ...claim, active: true }} />
      <PlaceLink place={claim.place} />
    </div>
  )
}
