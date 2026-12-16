import { useCallback, useEffect, useState } from 'react'

const key = 'spalten'

export interface Panes {
  /** Breite in Pixeln. null: Aufteilung der Oberfläche. */
  sourcesWidth: number | null
  evidenceWidth: number | null
  sourcesClosed: boolean
  evidenceClosed: boolean
}

const untouched: Panes = {
  sourcesWidth: null,
  evidenceWidth: null,
  sourcesClosed: false,
  evidenceClosed: false,
}

/** Breite und Zustand der Spalten, für alle Notebooks gleich und im Browser gemerkt. */
export function usePanes(): [Panes, (change: Partial<Panes>) => void] {
  const [panes, setPanes] = useState(read)
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(panes))
    } catch {
      // Ohne Speicher gilt die Aufteilung bis zum Neuladen.
    }
  }, [panes])
  return [panes, useCallback((change) => setPanes((before) => ({ ...before, ...change })), [])]
}

function read(): Panes {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return untouched
    const { sourcesWidth, evidenceWidth, sourcesClosed, evidenceClosed } = saved as Record<
      string,
      unknown
    >
    const width = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
    return {
      sourcesWidth: width(sourcesWidth),
      evidenceWidth: width(evidenceWidth),
      sourcesClosed: sourcesClosed === true,
      evidenceClosed: evidenceClosed === true,
    }
  } catch {
    return untouched
  }
}
