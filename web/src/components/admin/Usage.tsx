import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  TokenCounts,
  UsageDays,
  UsageGroup,
  UsageProvider,
  UsageView,
} from '../../../../src/shared/admin.ts'
import { adminApi } from '../../adminApi.ts'
import { messageOf } from '../../api.ts'
import { appName } from '../../lib/app.ts'
import {
  assignSlots,
  chartData,
  formatCostSum,
  formatNumber,
  formatUsd,
  providerName,
  purposeLabels,
  type Slots,
} from '../../lib/usage.ts'
import { UsageChart } from './UsageChart.tsx'

const periods: UsageDays[] = [7, 30, 90]

export function Usage() {
  const [days, setDays] = useState<UsageDays>(30)
  const [attempt, setAttempt] = useState(0)
  const [view, setView] = useState<UsageView | null>(null)
  const [slots, setSlots] = useState<Slots>(new Map())
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` löst „Erneut laden“ aus.
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setBusy(true)
    setError(null)
    adminApi.usage(days, signal).then(
      (next) => {
        if (signal.aborted) return
        setView(next)
        setSlots((known) => assignSlots(known, next.perDay))
        setBusy(false)
      },
      (reason) => {
        if (signal.aborted) return
        setError(messageOf(reason))
        setBusy(false)
      },
    )
    return () => controller.abort()
  }, [days, attempt])

  // Beim Laden bleibt der alte Stand blass stehen, nach einem Fehler stünde er unter dem falschen Zeitraum.
  const shown = view && (busy || view.days === days) ? view : null

  return (
    <section aria-labelledby="usage-title" className="admin-section" aria-busy={busy}>
      <div className="usage-head">
        <h2 ref={heading} id="usage-title" tabIndex={-1}>
          Token-Verbrauch
        </h2>
        <fieldset className="periods">
          <legend className="sr-only">Zeitraum</legend>
          {periods.map((period) => (
            <button
              key={period}
              type="button"
              aria-pressed={days === period}
              onClick={() => setDays(period)}
            >
              {period} Tage
            </button>
          ))}
        </fieldset>
      </div>
      <p className="sr-only" role="status">
        {!busy && shown ? `Verbrauch der letzten ${shown.days} Tage geladen.` : ''}
      </p>
      {error && (
        <div className="notice notice-error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="button small"
            onClick={() => {
              heading.current?.focus()
              setAttempt((n) => n + 1)
            }}
          >
            Verbrauch erneut laden
          </button>
        </div>
      )}
      {shown && (
        <div className="usage-body" data-stale={busy}>
          {shown.total.calls === 0 ? (
            <div className="usage-empty">
              <p>Kein Verbrauch in den letzten {shown.days} Tagen.</p>
              <p className="muted">
                {appName} zählt, sobald eine Quelle eingelesen oder eine Frage gestellt wird.
              </p>
            </div>
          ) : (
            <Figures view={shown} slots={slots} />
          )}
        </div>
      )}
    </section>
  )
}

function Figures({ view, slots }: { view: UsageView; slots: Slots }) {
  const data = useMemo(() => chartData(view.perDay, slots), [view, slots])
  return (
    <>
      <Providers providers={view.providers} />
      <Totals total={view.total} />
      <UsageChart key={view.days} data={data} />
      <GroupTable groups={view.groups} />
    </>
  )
}

function Providers({ providers }: { providers: UsageProvider[] }) {
  return (
    <div>
      <h3 id="providers-title">Kosten nach Anbieter</h3>
      <ul className="providers" aria-labelledby="providers-title">
        {providers.map((entry) => (
          <li key={entry.provider}>
            <span>{providerName(entry.provider)}</span>
            <span className="total-value">{entry.local ? 'kostenlos' : formatCostSum(entry)}</span>
            <span className="muted">
              {formatNumber(
                entry.inputTokens +
                  entry.outputTokens +
                  entry.cacheReadTokens +
                  entry.cacheWriteTokens,
              )}{' '}
              Tokens{entry.local && ', lokal'}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted">
        In US-Dollar, aus Tokens und Listenpreisen berechnet. Es gilt die Rechnung des Anbieters.
      </p>
    </div>
  )
}

function Totals({ total }: { total: TokenCounts }) {
  const tiles = [
    { label: 'Aufrufe', value: total.calls, note: 'Anfragen an ein Modell' },
    { label: 'Eingabe', value: total.inputTokens, note: 'Tokens ohne Cache' },
    { label: 'Ausgabe', value: total.outputTokens, note: 'Tokens' },
    {
      label: 'Cache',
      value: total.cacheReadTokens + total.cacheWriteTokens,
      note: `Tokens, davon ${formatNumber(total.cacheReadTokens)} gelesen`,
    },
  ]
  return (
    <dl className="totals">
      {tiles.map(({ label, value, note }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="total-value">{formatNumber(value)}</dd>
          <dd className="muted">{note}</dd>
        </div>
      ))}
    </dl>
  )
}

const columns: { key: keyof TokenCounts; label: string }[] = [
  { key: 'calls', label: 'Aufrufe' },
  { key: 'inputTokens', label: 'Eingabe' },
  { key: 'outputTokens', label: 'Ausgabe' },
  { key: 'cacheReadTokens', label: 'Cache gelesen' },
  { key: 'cacheWriteTokens', label: 'Cache geschrieben' },
]

function GroupTable({ groups }: { groups: UsageGroup[] }) {
  return (
    <div>
      <h3 id="groups-title">Nach Modell und Zweck</h3>
      <section
        className="table-scroll"
        aria-labelledby="groups-title"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Schmal scrollt die Tabelle seitlich, auch per Tastatur.
        tabIndex={0}
      >
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col">Modell und Zweck</th>
              {columns.map(({ key, label }) => (
                <th key={key} scope="col">
                  {label}
                </th>
              ))}
              <th scope="col">Kosten</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={JSON.stringify([group.provider, group.model, group.purpose])}>
                <th scope="row">
                  {group.model}
                  <span className="muted">
                    {purposeLabels[group.purpose]}, {providerName(group.provider)}
                  </span>
                </th>
                {columns.map(({ key }) => (
                  <td key={key}>{formatNumber(group[key])}</td>
                ))}
                <td>{group.costUsd === null ? 'unbekannt' : formatUsd(group.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
