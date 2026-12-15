import { useEffect, useRef, useState } from 'react'
import {
  type ChartData,
  dayForKey,
  formatCompact,
  formatDay,
  formatDayShort,
  formatNumber,
  labeledDays,
  niceTicks,
} from '../../lib/usage.ts'

const height = 240
const pad = { top: 12, right: 2, bottom: 26, left: 60 }
const plotHeight = height - pad.top - pad.bottom

/** Säule mit runden oberen Ecken, unten gerade. */
function column(x: number, y: number, width: number, tall: number): string {
  const r = Math.min(4, width / 2, tall)
  return `M${x},${y + tall}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + tall}Z`
}

/**
 * Tokens je Tag, gestapelt nach Modell. Für die Tastatur ist das Diagramm ein Schieberegler über die Tage,
 * Vorleseprogramme sagen so jeden Tag von selbst an. Die Tabelle darunter braucht weder Farben noch Maus.
 */
export function UsageChart({ data: { series, days } }: { data: ChartData }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hovered, setHovered] = useState<number | null>(null)
  const [cursor, setCursor] = useState(days.length - 1)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])

  const plotWidth = Math.max(0, width - pad.left - pad.right)
  const band = plotWidth / days.length
  const barWidth = Math.max(1, Math.min(24, band * 0.7))
  const ticks = niceTicks(Math.max(...days.map((day) => day.total)))
  const top = ticks.at(-1) ?? 1
  const y = (value: number) => pad.top + plotHeight * (1 - value / top)
  const labeled = labeledDays(days.length, plotWidth, 60)
  const peak = days.reduce((best, day) => (day.total > best.total ? day : best))

  const active = hovered ?? (focused ? cursor : null)
  const tip = active === null ? null : days[active]
  const tipX = active === null ? 0 : pad.left + band * (active + 0.5)

  const dayAt = (clientX: number) => {
    const left = box.current?.getBoundingClientRect().left ?? 0
    const index = Math.floor((clientX - left - pad.left) / band)
    return Math.min(days.length - 1, Math.max(0, index))
  }
  const describe = (index: number) => {
    const day = days[index]
    if (!day) return ''
    const parts = series.flatMap(({ label }, i) =>
      day.values[i] ? [`${label} ${formatNumber(day.values[i])}`] : [],
    )
    const detail = parts.length > 1 ? `, davon ${parts.join(', ')}` : ''
    return `${formatDay(day.day)}: ${formatNumber(day.total)} Tokens${detail}`
  }

  return (
    <div>
      <h3>Tokens je Tag</h3>
      <p className="muted">
        {series.length === 1 && `Modell ${series[0]?.label}. `}
        {peak.total > 0 &&
          `Am meisten am ${formatDay(peak.day)} mit ${formatNumber(peak.total)} Tokens.`}
      </p>
      {series.length > 1 && (
        <ul className="legend" aria-label="Modelle">
          {series.map(({ slot, label }) => (
            <li key={slot}>
              <span className={`swatch series-${slot}`} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={box}
        className="chart"
        role="slider"
        tabIndex={0}
        aria-label="Tokens je Tag, Tag wählen"
        aria-valuemin={1}
        aria-valuemax={days.length}
        aria-valuenow={cursor + 1}
        aria-valuetext={describe(cursor)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return
          const next = dayForKey(event.key, cursor, days.length)
          if (next === null) return
          event.preventDefault()
          setHovered(null)
          setCursor(next)
        }}
        onPointerMove={(event) => setHovered(dayAt(event.clientX))}
        onPointerLeave={() => setHovered(null)}
        onClick={(event) => setCursor(dayAt(event.clientX))}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  className={tick === 0 ? 'axis' : 'grid'}
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y(tick)}
                  y2={y(tick)}
                />
                <text x={pad.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">
                  {formatCompact(tick)}
                </text>
              </g>
            ))}
            {active !== null && (
              <rect
                className="chart-active"
                x={pad.left + band * active}
                y={pad.top}
                width={band}
                height={plotHeight}
              />
            )}
            {days.map((day, index) => {
              const x = pad.left + band * index + (band - barWidth) / 2
              const last = day.values.findLastIndex((value) => value > 0)
              let sum = 0
              return (
                <g key={day.day}>
                  {day.values.map((value, i) => {
                    if (value === 0) return null
                    // 2 px Abstand zum Segment darunter. Sehr kleine Werte bleiben 1 px sichtbar.
                    const bottom = y(sum) - (sum > 0 ? 2 : 0)
                    sum += value
                    const tall = Math.max(1, bottom - y(sum))
                    const slot = series[i]?.slot
                    return i === last ? (
                      <path
                        key={slot}
                        className={`series-${slot}`}
                        d={column(x, bottom - tall, barWidth, tall)}
                      />
                    ) : (
                      <rect
                        key={slot}
                        className={`series-${slot}`}
                        x={x}
                        y={bottom - tall}
                        width={barWidth}
                        height={tall}
                      />
                    )
                  })}
                  {labeled.has(index) && (
                    <text
                      x={Math.min(pad.left + band * (index + 0.5), width - 20)}
                      y={height - 8}
                      textAnchor="middle"
                    >
                      {formatDayShort(day.day)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
        {tip && (
          <div
            className="chart-tip"
            aria-hidden="true"
            style={tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }}
          >
            <p>
              <strong>{formatNumber(tip.total)}</strong> Tokens
            </p>
            <p className="muted">{formatDay(tip.day)}</p>
            {series.length > 1 && tip.total > 0 && (
              <ul>
                {series.map(({ slot, label }, i) =>
                  tip.values[i] ? (
                    <li key={slot}>
                      <span className={`swatch series-${slot}`} />
                      <span>{label}</span>
                      <span>{formatNumber(tip.values[i])}</span>
                    </li>
                  ) : null,
                )}
              </ul>
            )}
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary>Als Tabelle</summary>
        <section
          className="table-scroll"
          aria-label="Tokens je Tag als Tabelle"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollbar, auch per Tastatur.
          tabIndex={0}
        >
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">Tag</th>
                {series.map(({ slot, label }) => (
                  <th key={slot} scope="col">
                    {label}
                  </th>
                ))}
                {series.length > 1 && <th scope="col">Zusammen</th>}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.day}>
                  <th scope="row">{formatDay(day.day)}</th>
                  {series.map(({ slot }, i) => (
                    <td key={slot}>{formatNumber(day.values[i] ?? 0)}</td>
                  ))}
                  {series.length > 1 && <td>{formatNumber(day.total)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </details>
    </div>
  )
}
