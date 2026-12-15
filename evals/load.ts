import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
  const split: Split = { families: [], documents: new Map(), errors: [] }

  for (const entry of readdirSync(join(root, 'documents'), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    const path = join(entry.parentPath, entry.name)
    const key = path.slice(join(root, 'documents').length + 1)
    split.documents.set(key, readFileSync(path, 'utf8'))
  }

  for (const file of readdirSync(join(root, 'cases')).sort()) {
    if (!file.endsWith('.json')) continue
    let json: unknown
    try {
      json = JSON.parse(readFileSync(join(root, 'cases', file), 'utf8'))
    } catch {
      split.errors.push(`${file}: kein gültiges JSON`)
      continue
    }
    const result = familySchema.safeParse(json)
    if (!result.success) {
      for (const issue of result.error.issues) {
        split.errors.push(`${file}: ${issue.path.join('.')} (${issue.code})`)
      }
      continue
    }
    if (`${result.data.family}.json` !== file) split.errors.push(`${file}: family passt nicht`)
    split.families.push(result.data)
  }
  return split
}
