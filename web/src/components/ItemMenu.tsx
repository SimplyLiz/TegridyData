import { type FormEvent, type MouseEvent, useEffect, useId, useRef, useState } from 'react'
import { messageOf } from '../api.ts'
import { Icon } from './Icon.tsx'

type View = 'zu' | 'liste' | 'neu' | 'umbenennen' | 'loeschen'

interface Item {
  id: string
  name: string
  href: string
  /** Steht klein hinter dem Namen. */
  note?: string | undefined
}

interface Props {
  /** „Notebook“ oder „Chat“ */
  kind: string
  /** Der Schalter ist die Überschrift der Seite. */
  heading?: boolean
  listLabel: string
  items: Item[]
  current: { id: string; name: string }
  deleteWarning: string
  /** Gesetzt: Der letzte Eintrag bleibt, und das ist der Grund dafür. */
  keepLast?: string
  onOpened: () => void
  onShow: (item: Item) => void
  /** Fehlt, wenn das Anlegen woanders steht. */
  onCreate?: (name: string) => Promise<void>
  onRename: (name: string) => Promise<void>
  onDelete: () => Promise<void>
}

/** Name des offenen Notebooks oder Chats. Dahinter: wechseln, anlegen, umbenennen, löschen. */
export function ItemMenu(props: Props) {
  const { kind, items, current, onCreate, keepLast } = props
  const [view, setView] = useState<View>('zu')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const keep = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const onlyOne = keepLast !== undefined && items.length === 1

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

  const follow = (event: MouseEvent, item: Item) => {
    // Neuer Tab und neues Fenster bleiben Sache des Browsers.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    close()
    if (item.id !== current.id) props.onShow(item)
  }

  const button = (
    <button
      ref={toggle}
      type="button"
      className="item-toggle"
      aria-expanded={opened}
      aria-controls={panelId}
      onClick={() => {
        if (!opened) props.onOpened()
        go(opened ? 'zu' : 'liste')
      }}
    >
      <span className="sr-only">{kind}: </span>
      <span className="item-name">{current.name}</span>
      <Icon name="down" />
    </button>
  )

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape und Wegtabben sind nur Abkürzungen fürs Schließen.
    <div
      className="item-menu"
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
      {props.heading ? <h1>{button}</h1> : button}
      <div id={panelId} className="item-panel" hidden={!opened}>
        {view === 'liste' && (
          <>
            <nav aria-label={props.listLabel}>
              <ul className="item-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <a
                      href={item.href}
                      aria-current={item.id === current.id ? 'page' : undefined}
                      onClick={(event) => follow(event, item)}
                    >
                      {item.name}
                      {item.note && <span className="item-note"> {item.note}</span>}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="item-actions">
              {onCreate && (
                <button type="button" className="button small" onClick={() => go('neu')}>
                  <Icon name="plus" />
                  Neues {kind}
                </button>
              )}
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
                {keepLast}
              </p>
            )}
          </>
        )}
        {view === 'neu' && onCreate && (
          <NameForm
            key="neu"
            label={`Name des neuen ${kind}s`}
            initial=""
            action="Anlegen"
            busy={busy}
            error={error}
            onSubmit={(name) => void attempt(() => onCreate(name))}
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
              „{current.name}“ löschen? {props.deleteWarning} Das lässt sich nicht rückgängig
              machen.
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
