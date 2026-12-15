import { useCallback, useEffect, useState } from 'react'
import type { ApiKeysView, KeyProvider } from '../../../../src/shared/admin.ts'
import { adminApi } from '../../adminApi.ts'
import { messageOf } from '../../api.ts'
import { appName } from '../../lib/app.ts'
import { KeyCard } from './KeyCard.tsx'

const providers: { id: KeyProvider; name: string }[] = [
  { id: 'anthropic', name: 'Anthropic' },
  { id: 'openai', name: 'OpenAI' },
]

export function ApiKeys() {
  const [view, setView] = useState<ApiKeysView | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setView(await adminApi.keys())
    } catch (reason) {
      setError(messageOf(reason))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <section aria-labelledby="keys-title" className="admin-section" aria-busy={!view && !error}>
      <h2 id="keys-title">API-Schlüssel</h2>
      <p className="admin-intro">
        {appName} benutzt diese Schlüssel noch nicht. Antworten entstehen derzeit ohne Claude,
        direkt aus den gefundenen Textstellen. Du kannst Schlüssel hier schon hinterlegen und
        testen.
      </p>
      {error && (
        <div className="notice notice-error">
          <p role="alert">{error}</p>
          <button type="button" className="button small" onClick={() => void load()}>
            Schlüssel erneut laden
          </button>
        </div>
      )}
      {view && !view.storable && (
        <p className="notice notice-error">
          Schlüssel lassen sich gerade nicht speichern. Auf dem Server fehlt der Hauptschlüssel{' '}
          <code>EVERLAST_MASTER_KEY</code> (32 Byte, Base64), mit dem {appName} sie verschlüsselt.
        </p>
      )}
      {view && (
        <div className="key-cards">
          {providers.map(({ id, name }) => (
            <KeyCard
              key={id}
              provider={id}
              name={name}
              storable={view.storable}
              stored={view.keys.find((key) => key.provider === id) ?? null}
              onView={setView}
              onOutdated={() => void load()}
            />
          ))}
        </div>
      )}
    </section>
  )
}
