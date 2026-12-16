import type { NotebookView, SourceView } from '../../../src/shared/api.ts'
import type { NotebookState } from '../hooks/useNotebook.ts'
import type { useUploads } from '../hooks/useUploads.ts'
import { supportedKinds } from '../lib/fileKinds.ts'
import { displayTitle, versionTitle } from '../lib/title.ts'
import { FilePicker } from './FilePicker.tsx'
import { Icon } from './Icon.tsx'
import { SelectAll } from './SelectAll.tsx'
import { SourceItem } from './SourceItem.tsx'

export const privacyNote =
  'Je nach Einstellung des Servers gehen Dokumentinhalte und Fragen an OpenAI. In der fertigen Fassung gehen sie auch an Anthropic.'

interface Props {
  notebook: NotebookView
  pollError: string | null
  uploads: ReturnType<typeof useUploads>
  mutate: NotebookState['mutate']
  onDeleted: () => void
  announce: (text: string) => void
  onOpen: (textId: string, title: string) => void
  openTextId: string | null
  onCollapse: () => void
}

/** Name der neuesten Fassung der Quelle, zu der eine andere vorgeschlagen ist. So heißt sie in der Liste. */
function suggestedTitle({ sources }: NotebookView, { suggestion }: SourceView): string {
  const newest = sources.find(({ id }) => id === suggestion?.sourceId)?.versions[0]
  return newest ? versionTitle(newest) : displayTitle(suggestion?.title ?? '')
}

export function Sources(props: Props) {
  const { notebook, pollError, uploads, mutate, onDeleted, announce, onOpen, openTextId } = props
  return (
    <section className="sources" aria-labelledby="sources-title">
      <header className="pane-head">
        <h2 id="sources-title">Quellen</h2>
        <FilePicker multiple onFiles={(files) => void uploads.add(files)} testId="upload">
          <Icon name="plus" />
          Hinzufügen
        </FilePicker>
        <button
          type="button"
          className="icon-button only-wide"
          aria-label="Quellen einklappen"
          onClick={props.onCollapse}
        >
          <Icon name="panelLeft" />
        </button>
      </header>
      <div className="pane-scroll">
        {uploads.uploads.length > 0 && (
          <ul className="uploads">
            {uploads.uploads.map((upload) => (
              <li key={upload.key} data-failed={upload.error !== null}>
                <span className="file-name">{upload.file.name}</span>
                {upload.error ? (
                  <>
                    <p className="error-text" role="alert">
                      {upload.error}
                    </p>
                    <div className="row-actions">
                      {upload.retryable && (
                        <button
                          type="button"
                          className="button small"
                          onClick={() => void uploads.retry(upload)}
                        >
                          Erneut versuchen
                        </button>
                      )}
                      <button
                        type="button"
                        className="button small quiet"
                        onClick={() => uploads.dismiss(upload.key)}
                      >
                        Ausblenden
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="muted">Wird hochgeladen …</p>
                )}
              </li>
            ))}
          </ul>
        )}
        {pollError && (
          <p className="error-text poll-error" role="alert">
            {pollError} Gezeigt wird der letzte bekannte Stand.
          </p>
        )}
        {/* Zwei Häkchen setzt man schneller einzeln. */}
        {notebook.sources.length > 2 && <SelectAll notebook={notebook} mutate={mutate} />}
        {notebook.sources.length > 0 ? (
          <ul className="source-list">
            {notebook.sources.map((source) => (
              <SourceItem
                key={source.id}
                source={source}
                suggestedTitle={suggestedTitle(notebook, source)}
                mutate={mutate}
                onNewVersion={(files) => void uploads.add(files, source.id)}
                onDeleted={onDeleted}
                announce={announce}
                onOpen={onOpen}
                openTextId={openTextId}
              />
            ))}
          </ul>
        ) : (
          uploads.uploads.length === 0 && (
            <p className="muted sources-empty">
              Noch leer. {supportedKinds} lassen sich auch ins Fenster ziehen.
            </p>
          )
        )}
      </div>
      <p className="privacy">{privacyNote}</p>
    </section>
  )
}
