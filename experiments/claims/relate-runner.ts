import { writeFileSync } from 'node:fs'
import type { RelateDocument, Similarity } from '../../src/claims/candidates.ts'
import { reconcileClaim } from '../../src/claims/relate.ts'
import type { Supported } from '../../src/claims/state.ts'
import type { Embedder } from '../../src/embeddings/embedder.ts'
import type { StructuredModel } from '../../src/model/structured.ts'
import { appendLine, cutUnfinishedLine } from '../variants/format.ts'
import {
  type RelateInput,
  type RelateMeta,
  type RelateRow,
  readRelateLog,
} from './relate-format.ts'
import { measure } from './runner.ts'

/** Eine Zeile umfasst alle Aufrufe zu einer Aussage. */
const CLAIM_MS = 1_800_000

/** Legt die Datei an oder prüft, dass sie zum selben Versuch gehört. Gibt die fertigen Zeilen zurück. */
export function openRelateRun(
  path: string,
  meta: RelateMeta,
  resume: boolean,
): Map<string, RelateRow> {
  if (!resume) {
    writeFileSync(path, `${JSON.stringify(meta)}\n`, { flag: 'wx' })
    return new Map()
  }
  const log = readRelateLog(path)
  const same = {
    model: 'Modell',
    embedder: 'Embedding-Modell',
    relateVersion: 'Prompts, Schemas oder Grenzen',
    inputHash: 'Dokumente oder Aussagen',
  } as const
  for (const [key, name] of Object.entries(same) as [keyof typeof same, string][]) {
    if (log.meta[key] !== meta[key]) {
      throw new Error(`Fortsetzen nicht möglich, ${name} anders: ${log.meta[key]} → ${meta[key]}`)
    }
  }
  cutUnfinishedLine(path)
  appendLine(path, { type: 'fortsetzung', gitSha: meta.gitSha, startedAt: meta.startedAt })
  return new Map([...log.rows].filter(([, row]) => row.error === null))
}

/** Kosinus zwischen den Vektoren der Passagen. */
export async function passageSimilarity(
  documents: ReadonlyMap<string, RelateDocument>,
  embedder: Embedder,
): Promise<Similarity> {
  const entries = [...documents].flatMap(([id, { text, passages }]) =>
    passages.map((p) => ({ key: `${p.start}:${id}`, text: text.slice(p.start, p.end) })),
  )
  const vectors = await embedder.embed(
    entries.map((e) => e.text),
    'passage',
  )
  const byPassage = new Map(
    entries.map(({ key }, i) => {
      const vector = vectors[i]
      if (!vector) throw new Error(`Vektor für ${key} fehlt`)
      const length = Math.hypot(...vector)
      return [key, vector.map((v) => v / length)]
    }),
  )
  return (a, b) => {
    const x = byPassage.get(`${a.passageStart}:${a.documentTextId}`)
    const y = byPassage.get(`${b.passageStart}:${b.documentTextId}`)
    return x && y ? x.reduce((sum, v, i) => sum + v * (y[i] ?? 0), 0) : null
  }
}

/**
 * Spielt den Import Dokument für Dokument nach: Jede Aussage sieht nur ihr Dokument und die davor.
 * Nacheinander, weil LisaPC einen Slot hat und jede Zeile auf den früheren aufbaut.
 */
export async function runRelations(deps: {
  input: RelateInput
  model: StructuredModel
  similarity: Similarity
  /** Fertige Zeilen nach Aussage. */
  done: Map<string, RelateRow>
  write: (row: RelateRow) => void
  signal: AbortSignal
}): Promise<void> {
  const { input, model, similarity, done, write, signal } = deps
  const supported = new Map<string, Supported>()
  const relations: RelateRow['relations'] = []
  const apply = (row: RelateRow) => {
    relations.push(...row.relations)
    for (const entry of row.supported) supported.set(entry.claimId, entry.supported)
  }
  // Vorab alles Fertige: Beim Wiederholen einer Zeile gelten auch spätere Zeilen als bekannt.
  for (const row of done.values()) apply(row)
  const imported = new Set<string>()
  for (const [path, document] of input.documents) {
    imported.add(path)
    const documents = new Map([...input.documents].filter(([id]) => imported.has(id)))
    for (const { id } of input.claims.filter((c) => c.documentTextId === path)) {
      if (done.has(id)) continue
      const stock = input.claims
        .filter((c) => imported.has(c.documentTextId))
        .map((c) => ({ ...c, supported: supported.get(c.id) ?? c.supported }))
      const claim = stock.find((c) => c.id === id)
      if (!claim) throw new Error(`Aussage ${id} fehlt in ${document.title}`)
      // Beim Fortsetzen stehen schon Relationen zu späteren Dokumenten da.
      const known = new Set(stock.map((c) => c.id))
      const { value, ...result } = await measure(
        signal,
        (s) =>
          reconcileClaim(
            model,
            {
              claim,
              stock,
              documents,
              relations: relations.filter((r) => known.has(r.a) && known.has(r.b)),
              similarity,
            },
            s,
          ),
        CLAIM_MS,
      )
      // Von Hand abgebrochen ist kein Ergebnis, `--weiter` holt es nach.
      if (signal.aborted) return
      const { calls, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = result.usage
      const row: RelateRow = {
        type: 'abgleich',
        claimId: id,
        relations: (value?.relations ?? []).map((r) => ({ ...r, evidence: [...r.evidence] })),
        supported: value?.supported ?? [],
        error: result.error,
        usage: { calls, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
        ms: result.ms,
      }
      write(row)
      if (row.error === null) apply(row)
    }
  }
}
