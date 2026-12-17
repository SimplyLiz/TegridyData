import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type {
  ModelSettingKey,
  ModelsInput,
  ModelsView,
  SettingSource,
} from '../../../../src/shared/admin.ts'
import { adminApi } from '../../adminApi.ts'
import { messageOf } from '../../api.ts'
import { appName } from '../../lib/app.ts'

const settings: { key: ModelSettingKey; label: string; off: string }[] = [
  { key: 'answerModel', label: 'Antworten', off: 'Aus: nur Fundstellen, ohne Sprachmodell' },
  { key: 'knowledgeModel', label: 'Wissen und Widersprüche', off: 'Aus: keine Wissensebene' },
  { key: 'embeddings', label: 'Embeddings für die Suche', off: '' },
]

const NAMES: Record<string, string> = {
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'bge-m3': 'bge-m3, lokal über Ollama',
  'text-embedding-3-small': 'OpenAI text-embedding-3-small',
  'text-embedding-3-large': 'OpenAI text-embedding-3-large',
}

const SOURCES: Record<SettingSource, string> = {
  db: 'im Admin gewählt',
  env: 'aus der Umgebungsvariable',
  default: 'Standard',
}

/** So lange wartet die Seite höchstens auf den neu gestarteten Server. */
const RESTART_POLLS = 15
const RESTART_POLL_MS = 2000

type Draft = Record<ModelSettingKey, string>
const draftOf = (view: ModelsView): Draft => ({
  answerModel: view.answerModel.value,
  knowledgeModel: view.knowledgeModel.value,
  embeddings: view.embeddings.value,
})
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function Models() {
  const [view, setView] = useState<ModelsView | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'speichert' | 'startet_neu' | null>(null)
  const [news, setNews] = useState('')

  const show = useCallback((next: ModelsView) => {
    setView(next)
    setDraft(draftOf(next))
  }, [])

  const load = useCallback(async () => {
    setError(null)
    try {
      show(await adminApi.models())
    } catch (reason) {
      setError(messageOf(reason))
    }
  }, [show])

  useEffect(() => {
    void load()
  }, [load])

  /** Der Server ist kurz weg; danach zeigt er, womit er jetzt läuft. */
  const awaitRestart = async () => {
    for (let i = 0; i < RESTART_POLLS; i++) {
      await wait(RESTART_POLL_MS)
      try {
        const next = await adminApi.models()
        if (!next.restartPending) {
          show(next)
          setNews('Der Server läuft wieder mit der neuen Auswahl.')
          return
        }
      } catch {
        // noch nicht wieder da
      }
    }
    setError('Der Server ist nicht zurück. Bitte die Seite später neu laden.')
  }

  const changes: ModelsInput = {}
  if (view && draft) {
    for (const { key } of settings) {
      if (draft[key] !== view[key].value) changes[key] = draft[key]
    }
  }
  const changed = Object.keys(changes).length > 0

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
    setBusy('speichert')
    setError(null)
    setNews('')
    try {
      const saved = await adminApi.saveModels(changes)
      show(saved)
      if (saved.restarting) {
        setBusy('startet_neu')
        setNews('Gespeichert. Der Server startet neu …')
        await awaitRestart()
      } else {
        setNews('Gespeichert.')
      }
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(null)
    }
  }

  const embeddingsChanged = view && draft && draft.embeddings !== view.embeddings.running

  return (
    <section aria-labelledby="models-title" className="admin-section" aria-busy={!view && !error}>
      <h2 id="models-title">Modelle</h2>
      <p className="admin-intro">
        Welche Modelle {appName} benutzt. Claude braucht einen Anthropic-Schlüssel, die
        OpenAI-Embeddings einen OpenAI-Schlüssel. Eine Änderung wirkt erst nach einem Neustart des
        Servers.
      </p>
      {view && draft && (
        <form onSubmit={save} className="key-card models">
          {settings.map(({ key, label, off }) => {
            const setting = view[key]
            return (
              <div key={key} className="field">
                <label htmlFor={`model-${key}`}>{label}</label>
                <select
                  id={`model-${key}`}
                  value={draft[key]}
                  onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                  aria-describedby={`model-${key}-source`}
                >
                  {setting.options.map((option) => (
                    <option key={option} value={option}>
                      {option === 'off' ? off : (NAMES[option] ?? option)}
                    </option>
                  ))}
                </select>
                <p id={`model-${key}-source`} className="muted">
                  Gilt ab dem Start: {NAMES[setting.value] ?? setting.value},{' '}
                  {SOURCES[setting.source]}.
                  {setting.running !== setting.value &&
                    ` Läuft noch mit ${NAMES[setting.running] ?? setting.running}.`}
                  {key !== 'embeddings' &&
                    setting.source === 'default' &&
                    view.devModel &&
                    ` Solange nichts gewählt ist, antwortet das Entwicklungsmodell ${view.devModel}.`}
                </p>
              </div>
            )
          })}
          {embeddingsChanged && (
            <p className="notice notice-error">
              Neue Embeddings betten nach dem Neustart alle Quellen aller Konten neu ein. Das
              dauert, bis dahin findet die Suche weniger. Mit OpenAI kostet es Geld.
            </p>
          )}
          {view.restartPending && busy !== 'startet_neu' && (
            <p className="notice" role="status">
              Gespeichert, aber noch nicht wirksam: Der Server muss neu gestartet werden.
            </p>
          )}
          <div className="row-actions">
            <button
              type="submit"
              className="button primary"
              aria-disabled={busy !== null || !changed}
            >
              {busy === 'speichert'
                ? 'Speichert …'
                : busy === 'startet_neu'
                  ? 'Startet neu …'
                  : view.restartsItself
                    ? 'Speichern und neu starten'
                    : 'Speichern'}
            </button>
          </div>
        </form>
      )}
      {error && (
        <div className="notice notice-error">
          <p role="alert">{error}</p>
          {!view && (
            <button type="button" className="button small" onClick={() => void load()}>
              Modelle erneut laden
            </button>
          )}
        </div>
      )}
      <p className="key-news" role="status">
        {news}
      </p>
    </section>
  )
}
