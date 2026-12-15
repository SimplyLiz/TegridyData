import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type * as z from 'zod'
import { type Family, familySchema } from './schema.ts'

export interface Split {
  families: Family[]
  /** Pfad relativ zu `documents/` → unveränderter Text. */
  documents: Map<string, string>
  /** Formatfehler. Enthalten nie Inhalte, damit der Holdout beim Prüfen verborgen bleibt. */
  errors: string[]
}

export type SplitName = 'dev' | 'holdout'

const ROOTS: Record<SplitName, string> = {
  dev: import.meta.dirname,
  holdout: join(import.meta.dirname, 'holdout'),
}

export function loadSplit(name: SplitName): Split {
  const root = ROOTS[name]
  const documents = readDocuments(join(root, 'documents'))
  const errors: string[] = []
  const families = readJsonFiles(join(root, 'cases'), familySchema, errors, (f) => f.family)
  return { families, documents, errors }
}

/** Pfad relativ zu `root` → unveränderter Text. */
export function readDocuments(root: string): Map<string, string> {
  const documents = new Map<string, string>()
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    const path = join(entry.parentPath, entry.name)
    documents.set(path.slice(root.length + 1), readFileSync(path, 'utf8'))
  }
  return documents
}

/** Liest alle JSON-Dateien eines Ordners. Formatfehler landen in `errors`, ohne Inhalte. */
export function readJsonFiles<T>(
  root: string,
  schema: z.ZodType<T>,
  errors: string[],
  nameOf: (value: T) => string,
): T[] {
  const values: T[] = []
  for (const file of readdirSync(root).sort()) {
    if (!file.endsWith('.json')) continue
    let json: unknown
    try {
      json = JSON.parse(readFileSync(join(root, file), 'utf8'))
    } catch {
      errors.push(`${file}: kein gültiges JSON`)
      continue
    }
    const result = schema.safeParse(json)
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push(`${file}: ${issue.path.join('.')} (${issue.code})`)
      }
      continue
    }
    if (`${nameOf(result.data)}.json` !== file) errors.push(`${file}: Name passt nicht zum Inhalt`)
    values.push(result.data)
  }
  return values
}
