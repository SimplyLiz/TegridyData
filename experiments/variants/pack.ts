/** Ein Novara-Paket als Fallsatz des Harness. Gold bleibt hier und geht nie an Import oder Modell. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { Split } from '../../evals/load.ts'
import type { EvalCase } from '../../evals/schema.ts'
import { docxExtractor } from '../../src/extract/docx.ts'
import { mdExtractor } from '../../src/extract/md.ts'
import { pdfExtractor } from '../../src/extract/pdf.ts'
import { txtExtractor } from '../../src/extract/txt.ts'

export const PACKS = {
  challenge: { folder: 'novara-challenge', gold: 'gold' },
  stress: { folder: 'novara-counterevidence', gold: '03_Evaluation_DO_NOT_INGEST' },
} as const
export type PackName = keyof typeof PACKS

interface GoldQuote {
  document_id: string
  quote: string
  role?: string
}
interface GoldCase {
  id: string
  family?: string
  category: string
  selected_documents: string[]
  question: string
  evidence: GoldQuote[]
  counterevidence_targets?: GoldQuote[]
  conflict_endpoint_targets?: GoldQuote[]
  resolution_targets?: GoldQuote[]
}

export interface Target {
  /** Dokument-ID und Rolle, zum Beispiel `NIM-B counterevidence`. */
  name: string
  document: string
  start: number
  end: number
}
export interface PackCase {
  id: string
  family: string
  category: string
  evidence: Target[]
  counter: Target[]
  endpoints: Target[]
  resolution: Target[]
  /** Zitate, die schon im extrahierten Text fehlen. */
  unreadable: string[]
}
export interface Pack {
  split: Split
  originals: Map<string, Uint8Array>
  cases: PackCase[]
}

const extractors = {
  '.pdf': pdfExtractor,
  '.docx': docxExtractor,
  '.md': mdExtractor,
  '.txt': txtExtractor,
}

/** Stelle des Zitats, nur Leerraum darf abweichen. null, wenn es nicht genau einmal dasteht. */
export function locate(text: string, quote: string): { start: number; end: number } | null {
  const words = quote.trim().split(/\s+/)
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  const found = [...text.matchAll(new RegExp(pattern, 'g'))]
  const [hit] = found
  return hit && found.length === 1 ? { start: hit.index, end: hit.index + hit[0].length } : null
}

export async function loadPack(name: PackName): Promise<Pack> {
  const root = join(import.meta.dirname, '..', PACKS[name].folder)
  const gold = (file: string) =>
    JSON.parse(readFileSync(join(root, PACKS[name].gold, `${file}.json`), 'utf8'))
  const manifest = gold('manifest') as Record<string, { path: string; sha256: string }>
  const goldCases = gold('qa_cases') as GoldCase[]

  const originals = new Map<string, Uint8Array>()
  const documents = new Map<string, string>()
  for (const [id, { path, sha256 }] of Object.entries(manifest)) {
    const bytes = readFileSync(join(root, path))
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
      throw new Error(`${id}: Datei weicht vom Manifest ab`)
    }
    const extractor = extractors[extname(path) as keyof typeof extractors]
    originals.set(path, bytes)
    documents.set(path, (await extractor.extract(bytes)).text)
  }

  const pathOf = (id: string) => {
    const entry = manifest[id]
    if (!entry) throw new Error(`${id} fehlt im Manifest`)
    return entry.path
  }
  const cases = goldCases.map((c): PackCase => {
    const unreadable = new Set<string>()
    const targets = (quotes: GoldQuote[] = []) => {
      const found = new Map<string, Target>()
      for (const { document_id, quote, role } of quotes) {
        const document = pathOf(document_id)
        const spot = locate(documents.get(document) ?? '', quote)
        const label = role ? `${document_id} ${role}` : document_id
        if (!spot) unreadable.add(`${label}: ${quote}`)
        else {
          found.set(`${document}:${spot.start}:${spot.end}`, { name: label, document, ...spot })
        }
      }
      return [...found.values()]
    }
    return {
      id: c.id,
      family: c.family ?? '',
      category: c.category,
      evidence: targets(c.evidence),
      counter: targets(c.counterevidence_targets),
      endpoints: targets(c.conflict_endpoint_targets),
      resolution: targets(c.resolution_targets),
      unreadable: [...unreadable],
    }
  })

  // Nur Frage und Dokumentauswahl gehen weiter. Sollantwort und Belege bleiben leer.
  const evalCases = goldCases.map((c): EvalCase => {
    const selected = new Set(c.selected_documents.map(pathOf))
    return {
      id: c.id,
      category: 'fakt',
      question: c.question,
      deselected: [...documents.keys()].filter((path) => !selected.has(path)),
      expected: { status: 'beantwortet', answer: '-', facts: [], forbidden: [] },
      evidence: [],
      relations: [],
      note: '-',
    }
  })
  const titled = [...documents.keys()].map((path) => ({
    path,
    title: basename(path, extname(path)),
    date: null,
  }))
  const split: Split = {
    families: [{ family: name, description: '-', documents: titled, cases: evalCases }],
    documents,
    errors: [],
  }
  return { split, originals, cases }
}
