import { type FormEvent, type MouseEvent, useEffect, useId, useRef, useState } from 'react'
import type { NotebookView } from '../../../src/shared/api.ts'
import { messageOf } from '../api.ts'
import { notebookPath } from '../lib/route.ts'
import { Icon } from './Icon.tsx'

type View = 'zu' | 'liste' | 'neu' | 'umbenennen' | 'loeschen'

interface Props {
  notebooks: NotebookView[]
  current: NotebookView
  onOpened: () => void
  onShow: (notebook: NotebookView) => void
  onCreate: (name: string) => Promise<void>
  onRename: (name: string) => Promise<void>
  onDelete: () => Promise<void>
}

/** Name des offenen Notebooks. Dahinter: wechseln, anlegen, umbenennen, löschen. */
export function NotebookMenu(props: Props) {
  const { notebooks, current } = props
  const [view, setView] = useState<View>('zu')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const onlyOne = notebooks.length === 1

  const go = (next: View) => {
    setError(null)
    setView(next)
  }
  const close = () => {
    go('zu')
    toggle.current?.focus()
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: Auch „Zurück“ im Browser schließt das Menü.
  useEffect(() => {
    setError(null)
    setView('zu')
  }, [current.id])

  useEffect(() => {
    if (view === 'loeschen') keep.current?.focus()
  }, [view])

  const opened = view !== 'zu'
  useEffect(() => {
    if (!opened) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setView('zu')
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [opened])

  const attempt = async (change: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await change()
      close()
    } catch (reason) {
      setError(messageOf(reason))
    } finally {
      setBusy(false)
    }
  }

  const follow = (event: MouseEvent, notebook: NotebookView) => {
    // Neuer Tab und neues Fenster bleiben Sache des Browsers.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    close()
    if (notebook.id !== current.id) props.onShow(notebook)
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape und Wegtabben sind nur Abkürzungen fürs Schließen.
    <div
      className="notebook-menu"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !opened) return
        event.stopPropagation()
        close()
      }}
      onBlur={(event) => {
        // Ohne neues Ziel hat nur das Fenster den Fokus verloren.
        const next = event.relatedTarget
        if (next && !event.currentTarget.contains(next)) setView('zu')
      }}
    >
      <h1>
        <button
          ref={toggle}
          type="button"
          className="notebook-toggle"
          aria-expanded={opened}
          aria-controls={panelId}
          onClick={() => {
            if (!opened) props.onOpened()
            go(opened ? 'zu' : 'liste')
          }}
        >
          <span className="sr-only">Notebook: </span>
          <span className="notebook-name">{current.name}</span>
          <Icon name="down" />
        </button>
      </h1>
      <div id={panelId} className="notebook-panel" hidden={!opened}>
        {view === 'liste' && (
          <>
            <nav aria-label="Notebooks">
              <ul className="notebook-list">
                {notebooks.map((notebook) => (
                  <li key={notebook.id}>
                    <a
                      href={notebookPath(notebook.id)}
                      aria-current={notebook.id === current.id ? 'page' : undefined}
                      onClick={(event) => follow(event, notebook)}
                    >
                      {notebook.name}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="notebook-actions">
              <button type="button" className="button small" onClick={() => go('neu')}>
                <Icon name="plus" />
                Neues Notebook
              </button>
              <button type="button" className="button small" onClick={() => go('umbenennen')}>
                Umbenennen
              </button>
              <button
                type="button"
                className="button small danger"
                // Bleibt erreichbar, damit auch die Tastatur den Grund erfährt.
                aria-disabled={onlyOne}
                aria-describedby={onlyOne ? `${panelId}-grund` : undefined}
                onClick={() => !onlyOne && go('loeschen')}
              >
                Löschen
              </button>
            </div>
            {onlyOne && (
              <p id={`${panelId}-grund`} className="muted">
                Das letzte Notebook lässt sich nicht löschen.
              </p>
            )}
          </>
        )}
        {view === 'neu' && (
          <NameForm
            key="neu"
            label="Name des neuen Notebooks"
            initial=""
            action="Anlegen"
            busy={busy}
            error={error}
            onSubmit={(name) => void attempt(() => props.onCreate(name))}
            onCancel={close}
          />
        )}
        {view === 'umbenennen' && (
          <NameForm
            key="umbenennen"
            label="Neuer Name"
            initial={current.name}
            action="Umbenennen"
            busy={busy}
            error={error}
            onSubmit={(name) => void attempt(() => props.onRename(name))}
            onCancel={close}
          />
        )}
        {view === 'loeschen' && (
          <div className="confirm">
            <p>
              „{current.name}“ löschen? Alle Quellen und Antworten darin werden mitgelöscht. Das
              lässt sich nicht rückgängig machen.
            </p>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <div className="row-actions">
              <button
                type="button"
                className="button small danger"
                aria-disabled={busy}
                onClick={() => void attempt(props.onDelete)}
              >
                Endgültig löschen
              </button>
              <button ref={keep} type="button" className="button small" onClick={close}>
                Behalten
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

interface NameFormProps {
  label: string
  initial: string
  action: string
  busy: boolean
  error: string | null
  onSubmit: (name: string) => void
  onCancel: () => void
}

function NameForm({ label, initial, action, busy, error, onSubmit, onCancel }: NameFormProps) {
  const [name, setName] = useState(initial)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const trimmed = name.trim()

  useEffect(() => field.current?.select(), [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (trimmed) onSubmit(trimmed)
  }
  return (
    <form className="name-form" onSubmit={submit}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={field}
        value={name}
        maxLength={100}
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
      />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="row-actions">
        <button
          type="submit"
          className="button small primary"
          disabled={!trimmed}
          aria-disabled={busy}
        >
          {action}
        </button>
        <button type="button" className="button small" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  )
}
