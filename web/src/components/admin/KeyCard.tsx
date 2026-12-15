import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type {
  ApiKeysView,
  ApiKeyView,
  KeyProvider,
  KeyTestView,
} from '../../../../src/shared/admin.ts'
import { adminApi } from '../../adminApi.ts'
import { ApiFailure, messageOf } from '../../api.ts'
import { appName } from '../../lib/app.ts'
import { formatDateTime } from '../../lib/format.ts'

const testTexts: Record<KeyTestView['result'], string> = {
  ok: 'Der Schlüssel funktioniert.',
  abgelehnt: 'Der Anbieter lehnt den Schlüssel ab.',
  limit: 'Der Anbieter meldet ein erreichtes Limit. Versuch es später noch einmal.',
  timeout: 'Der Anbieter hat nicht rechtzeitig geantwortet.',
  nicht_erreichbar: 'Der Anbieter ist nicht erreichbar.',
  unerwartet: 'Der Anbieter hat unerwartet geantwortet. Ob der Schlüssel gilt, ist offen.',
}

interface Props {
  provider: KeyProvider
  name: string
  storable: boolean
  stored: ApiKeyView | null
  onView: (view: ApiKeysView) => void
  /** Der Server kennt einen anderen Stand, etwa durch einen zweiten Tab. */
  onOutdated: () => void
}

export function KeyCard({ provider, name, storable, stored, onView, onOutdated }: Props) {
  const id = useId()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState<'speichern' | 'testen' | 'loeschen' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [news, setNews] = useState('')
  const [confirming, setConfirming] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const keep = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirming) keep.current?.focus()
  }, [confirming])

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>) => {
    if (busy) return
    setBusy(kind)
    setError(null)
    setNews('')
    try {
      await action()
    } catch (reason) {
      setError(
        kind === 'speichern'
          ? `${messageOf(reason)} Der Schlüssel wurde nicht übernommen, das Feld ist wieder leer.`
          : messageOf(reason),
      )
      if (kind === 'speichern') input.current?.focus()
      if (reason instanceof ApiFailure && [404, 409].includes(reason.status)) onOutdated()
    } finally {
      setBusy(null)
    }
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    const secret = value.trim()
    if (busy || !secret) return
    // Der Klartext bleibt keinen Moment länger im Zustand als nötig, gleich wie es ausgeht.
    setValue('')
    void run('speichern', async () => {
      onView(await adminApi.createKey(provider, secret))
      setNews('Schlüssel gespeichert.')
      heading.current?.focus()
    })
  }

  const test = (keyId: string) =>
    run('testen', async () => setNews(testTexts[(await adminApi.testKey(keyId)).result]))

  const destroy = (keyId: string) =>
    run('loeschen', async () => {
      onView(await adminApi.deleteKey(keyId))
      setConfirming(false)
      setNews('Schlüssel gelöscht.')
      heading.current?.focus()
    })

  const cancel = () => {
    setConfirming(false)
    requestAnimationFrame(() => remove.current?.focus())
  }

  return (
    <section className="key-card" aria-labelledby={`${id}-title`}>
      <h3 ref={heading} id={`${id}-title`} tabIndex={-1}>
        {name}
      </h3>
      {stored ? (
        <>
          <dl className="key-facts">
            <dt>Schlüssel</dt>
            <dd>
              <span className="sr-only">endet auf </span>
              <code>
                <span aria-hidden="true">…</span>
                {stored.last4}
              </code>
            </dd>
            <dt>Gespeichert</dt>
            <dd>{formatDateTime(stored.createdAt)}</dd>
          </dl>
          {stored.readable ? (
            <p className="muted">
              Der volle Schlüssel lässt sich nicht mehr anzeigen oder ändern. Zum Ersetzen löschen
              und neu eintragen.
            </p>
          ) : (
            <p className="notice notice-error">
              {appName} kann diesen Schlüssel nicht entschlüsseln.{' '}
              {storable ? (
                <>
                  Der <code>EVERLAST_MASTER_KEY</code> auf dem Server ist nicht mehr der von damals.
                  Setz den alten wieder ein, oder lösche den Schlüssel und trag ihn neu ein.
                </>
              ) : (
                <>
                  Mit dem bisherigen <code>EVERLAST_MASTER_KEY</code> geht es wieder.
                </>
              )}
            </p>
          )}
          {confirming ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: Escape ist nur eine Abkürzung für „Behalten“.
            <div className="confirm" onKeyDown={(event) => event.key === 'Escape' && cancel()}>
              <p id={`${id}-confirm`}>
                Schlüssel …{stored.last4} löschen? Das lässt sich nicht rückgängig machen. Beim
                Anbieter bleibt er gültig, bis du ihn dort widerrufst.
              </p>
              <div className="row-actions">
                <button
                  type="button"
                  className="button danger"
                  aria-disabled={busy !== null}
                  onClick={() => void destroy(stored.id)}
                >
                  {busy === 'loeschen' ? 'Löscht …' : 'Endgültig löschen'}
                </button>
                <button
                  ref={keep}
                  type="button"
                  className="button"
                  aria-describedby={`${id}-confirm`}
                  onClick={cancel}
                >
                  Behalten
                </button>
              </div>
            </div>
          ) : (
            <div className="row-actions">
              {stored.readable && (
                <button
                  type="button"
                  className="button"
                  aria-label={`${name}-Schlüssel testen`}
                  aria-disabled={busy !== null}
                  onClick={() => void test(stored.id)}
                >
                  {busy === 'testen' ? 'Testet …' : 'Testen'}
                </button>
              )}
              <button
                ref={remove}
                type="button"
                className="button danger"
                aria-label={`${name}-Schlüssel löschen`}
                aria-disabled={busy !== null}
                onClick={() => {
                  if (busy) return
                  setNews('')
                  setError(null)
                  setConfirming(true)
                }}
              >
                Löschen
              </button>
            </div>
          )}
        </>
      ) : storable ? (
        <form onSubmit={save} className="field" autoComplete="off">
          <label htmlFor={`${id}-value`}>Schlüssel für {name}</label>
          <div className="field-row">
            <input
              ref={input}
              id={`${id}-value`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              required
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-invalid={error !== null}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
            />
            <button type="submit" className="button primary" aria-disabled={busy !== null}>
              {busy === 'speichern' ? 'Speichert …' : 'Speichern'}
            </button>
          </div>
          <p id={`${id}-hint`} className="muted">
            Nach dem Speichern nicht mehr lesbar und nicht änderbar.
          </p>
        </form>
      ) : (
        <p className="muted">Kein Schlüssel hinterlegt.</p>
      )}
      {error && (
        <p id={`${id}-error`} className="error-text" role="alert">
          {error}
        </p>
      )}
      <p className="key-news" role="status">
        {news}
      </p>
    </section>
  )
}
