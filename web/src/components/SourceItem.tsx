import { useEffect, useRef, useState } from 'react'
import type { ImportView, SourceView, VersionView } from '../../../src/shared/api.ts'
import { api, messageOf } from '../api.ts'
import type { NotebookState } from '../hooks/useNotebook.ts'
import { kindLabel } from '../lib/fileKinds.ts'
import {
  formatDateTime,
  formatPages,
  formatRecent,
  importSteps,
  isImporting,
} from '../lib/format.ts'
import { isReconciled, type KnowledgeSource, runOf, versionStatus } from '../lib/knowledge.ts'
import { fileTitle, versionTitle } from '../lib/title.ts'
import { FilePicker } from './FilePicker.tsx'
import { Icon } from './Icon.tsx'
import { KindIcon } from './KindIcon.tsx'
import { useKnowledgeContext } from './knowledge/context.ts'
import { Suggestion } from './Suggestion.tsx'

interface Props {
  source: SourceView
  suggestedTitle: string
  mutate: NotebookState['mutate']
  onNewVersion: (files: File[]) => void
  onDeleted: () => void
  announce: (text: string) => void
  onOpen: (textId: string, title: string) => void
  openTextId: string | null
}

const moreId = (sourceId: string) => `mehr-${sourceId}`

export function SourceItem(props: Props) {
  const { source, suggestedTitle, mutate, onNewVersion, onDeleted, announce, onOpen, openTextId } =
    props
  const [panel, setPanel] = useState<'zu' | 'aktionen' | 'loeschen'>('zu')
  const [showOlder, setShowOlder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { knowledge, show } = useKnowledgeContext()
  const keep = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const [newest, ...older] = source.versions
  const olderSelected = older.filter((version) => version.selected).length
  const panelId = `aktionen-${source.id}`

  useEffect(() => {
    if (panel === 'loeschen') keep.current?.focus()
  }, [panel])

  if (!newest) return null
  const title = versionTitle(newest)

  const attempt = async (...change: Parameters<NotebookState['mutate']>) => {
    setError(null)
    try {
      await mutate(...change)
      return true
    } catch (reason) {
      setError(messageOf(reason))
      return false
    }
  }

  const select = (version: VersionView, selected: boolean) =>
    attempt(
      () => api.select(version.id, selected),
      (notebook) => ({
        ...notebook,
        sources: notebook.sources.map((other) => ({
          ...other,
          versions: other.versions.map((v) => (v.id === version.id ? { ...v, selected } : v)),
        })),
      }),
    )

  const backToMore = () => {
    setPanel('zu')
    more.current?.focus()
  }

  const versionRow = (version: VersionView, label: string) => (
    <VersionRow
      version={version}
      number={source.versions.length - source.versions.indexOf(version)}
      single={source.versions.length === 1}
      label={label}
      open={version.documentTextId !== null && version.documentTextId === openTextId}
      onSelect={(selected) => void select(version, selected)}
      onRetry={() => void attempt(() => api.retry(version.id))}
      onOpen={() =>
        version.documentTextId && onOpen(version.documentTextId, fileTitle(version.fileName))
      }
    />
  )

  return (
    <li className="source">
      <div className="source-main">
        {versionRow(newest, title)}
        <button
          ref={more}
          id={moreId(source.id)}
          type="button"
          className="icon-button"
          aria-expanded={panel !== 'zu'}
          aria-controls={panelId}
          aria-label={`Aktionen für ${title}`}
          onClick={() => setPanel(panel === 'zu' ? 'aktionen' : 'zu')}
        >
          <Icon name="more" />
        </button>
      </div>
      <div id={panelId} hidden={panel === 'zu'} className="source-panel">
        {panel === 'aktionen' && (
          <div className="row-actions">
            <p className="version-meta">
              {kindLabel(newest.kind)}, hinzugefügt am {formatDateTime(newest.createdAt)}
            </p>
            {source.versions.length === 1 && hasChanges(newest, knowledge) && (
              <button
                type="button"
                className="button small"
                onClick={() => show({ kind: 'diff', versionId: newest.id })}
              >
                Änderungen am Wissen
              </button>
            )}
            <FilePicker
              onFiles={(files) => {
                onNewVersion(files)
                setPanel('zu')
              }}
            >
              Neue Fassung hochladen
            </FilePicker>
            <button
              type="button"
              className="button small danger"
              onClick={() => setPanel('loeschen')}
            >
              Löschen
            </button>
          </div>
        )}
        {panel === 'loeschen' && (
          // biome-ignore lint/a11y/noStaticElementInteractions: Escape ist nur eine Abkürzung für „Behalten“.
          <div
            className="confirm"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              backToMore()
            }}
          >
            <p>
              {source.versions.length > 1
                ? `Quelle mit allen ${source.versions.length} Fassungen löschen?`
                : 'Quelle löschen?'}{' '}
              Zitate in früheren Antworten bleiben lesbar.
            </p>
            <div className="row-actions">
              <button
                type="button"
                className="button small danger"
                onClick={async () => {
                  if (await attempt(() => api.deleteSource(source.id))) onDeleted()
                }}
              >
                Endgültig löschen
              </button>
              <button ref={keep} type="button" className="button small" onClick={backToMore}>
                Behalten
              </button>
            </div>
          </div>
        )}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {source.suggestion && (
        <Suggestion
          reason={source.suggestion.reason}
          title={suggestedTitle}
          onDecide={async (accept) => {
            const { suggestion } = source
            if (!suggestion || !(await attempt(() => api.decideSuggestion(source.id, accept))))
              return
            announce(
              accept
                ? `Als neue Fassung von ${suggestedTitle} übernommen.`
                : `${title} bleibt eine eigene Quelle.`,
            )
            // Der Vorschlag ist weg, beim Annehmen auch diese Quelle. Der Fokus braucht einen neuen Ort.
            const target = moreId(accept ? suggestion.sourceId : source.id)
            requestAnimationFrame(() => document.getElementById(target)?.focus())
          }}
        />
      )}
      {older.length > 0 && (
        <>
          <button
            type="button"
            className="disclosure"
            aria-expanded={showOlder}
            onClick={() => setShowOlder(!showOlder)}
          >
            <Icon name="down" />
            {older.length === 1 ? '1 frühere Fassung' : `${older.length} frühere Fassungen`}
            {olderSelected > 0 && `, ${olderSelected} ausgewählt`}
          </button>
          {showOlder && (
            <>
              <p className="older-note">
                Frühere Fassungen lassen sich mit der neuen zusammen durchsuchen, etwa für Fragen zu
                einem früheren Zeitraum.
              </p>
              <ul className="older">
                {older.map((version) => (
                  <li key={version.id}>{versionRow(version, version.fileName)}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </li>
  )
}

/** Ob sich zeigen lässt, was die Fassung am Wissen geändert hat. */
const hasChanges = (version: VersionView, { view, unsupported }: KnowledgeSource) =>
  !unsupported && view?.available !== false && isReconciled(runOf(view, version.id))

interface VersionRowProps {
  version: VersionView
  /** Einzige Fassung ihrer Quelle. Art und Datum stehen dann nur bei den Aktionen. */
  single: boolean
  /** Zählt ab der ältesten Fassung. */
  number: number
  label: string
  open: boolean
  onSelect: (selected: boolean) => void
  onRetry: () => void
  onOpen: () => void
}

function VersionRow(props: VersionRowProps) {
  const { version, single, number, label, open, onSelect, onRetry, onOpen } = props
  const searchable = version.import.status === 'durchsuchbar'
  return (
    <div className="version">
      <input
        type="checkbox"
        checked={version.selected}
        disabled={!searchable}
        aria-label={`${label} durchsuchen`}
        onChange={(event) => onSelect(event.target.checked)}
      />
      <KindIcon kind={version.kind} />
      <div className="version-body">
        <button
          type="button"
          className="version-title"
          disabled={version.documentTextId === null}
          aria-current={open || undefined}
          title={`${version.fileName}, hinzugefügt am ${formatDateTime(version.createdAt)}`}
          onClick={onOpen}
        >
          {label}
        </button>
        {!single && (
          <p className="version-meta">
            Fassung {number}, {formatRecent(version.createdAt)}
          </p>
        )}
        {version.pagesWithoutText.length > 0 && (
          <p className="unreadable">
            {version.pagesWithoutText.length === 1 ? 'Seite' : 'Seiten'}{' '}
            {formatPages(version.pagesWithoutText)} ohne lesbaren Text,{' '}
            {version.pagesWithoutText.length === 1 ? 'wird' : 'werden'} nicht durchsucht
          </p>
        )}
        <ImportProgress view={version.import} />
        {searchable && <KnowledgeStatus version={version} single={single} />}
        {version.import.status === 'fehler' && version.import.retryable && (
          <button type="button" className="button small" onClick={onRetry}>
            Erneut versuchen
          </button>
        )}
      </div>
    </div>
  )
}

/** Erschließen läuft nach dem Import. Durchsuchbar ist die Fassung dann schon. */
function KnowledgeStatus({ version, single }: { version: VersionView; single: boolean }) {
  const { knowledge, show } = useKnowledgeContext()
  const [error, setError] = useState<string | null>(null)
  const { text, tone } = versionStatus(version, knowledge)
  const run = runOf(knowledge.view, version.id)
  const available = !knowledge.unsupported && knowledge.view?.available !== false
  return (
    <>
      <p className={tone === 'normal' ? 'sr-only' : 'knowledge-status'} data-tone={tone}>
        {text}
      </p>
      {available && tone === 'läuft' && run && run.total > 0 && (
        <progress value={run.done} max={run.total} aria-label="Wissen erschließen" />
      )}
      {available && run?.status === 'fehler' && run.error && (
        <p className="version-meta">{run.error}</p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {available && run?.status === 'fehler' && run.retryable && (
        <button
          type="button"
          className="button small"
          onClick={() => {
            setError(null)
            knowledge.retry(version.id).catch((reason) => setError(messageOf(reason)))
          }}
        >
          Erschließen wiederholen
        </button>
      )}
      {!single && hasChanges(version, knowledge) && (
        <button
          type="button"
          className="link small-link"
          onClick={() => show({ kind: 'diff', versionId: version.id })}
        >
          Änderungen am Wissen
        </button>
      )}
    </>
  )
}

function ImportProgress({ view }: { view: ImportView }) {
  if (view.status === 'durchsuchbar') return null
  const index = importSteps.findIndex((entry) => entry.step === view.step)
  const label = importSteps[index]?.label ?? view.step
  if (view.status === 'fehler') {
    return (
      <p className="error-text">
        {view.error ?? 'Unbekannter Fehler.'} Gescheitert bei „{label}“.
      </p>
    )
  }
  const inner = view.total > 0 ? Math.min(1, view.done / view.total) : 0
  return (
    <div className="import">
      <p>
        {view.status === 'wartet' ? 'Wartet auf: ' : ''}
        {label}
        {isImporting(view) && view.total > 1 && (
          <span className="count">
            {' '}
            {view.done}/{view.total}
          </span>
        )}
      </p>
      <div
        className="steps"
        role="progressbar"
        aria-label="Import"
        aria-valuemin={0}
        aria-valuemax={importSteps.length}
        aria-valuenow={index}
        aria-valuetext={`Schritt ${index + 1} von ${importSteps.length}: ${label}`}
      >
        {importSteps.map((entry, i) => (
          <span key={entry.step}>
            <span style={{ width: `${i < index ? 100 : i === index ? inner * 100 : 0}%` }} />
          </span>
        ))}
      </div>
    </div>
  )
}
