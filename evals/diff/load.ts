import { join } from 'node:path'
import { readDocuments, readJsonFiles } from '../load.ts'
import { type DiffPair, pairSchema } from './schema.ts'

export interface DiffSet {
  pairs: DiffPair[]
  /** Pfad relativ zu `diff/documents/` → unveränderter Text. */
  documents: Map<string, string>
  errors: string[]
}

export function loadDiffSet(): DiffSet {
  const root = import.meta.dirname
  const errors: string[] = []
  const pairs = readJsonFiles(join(root, 'pairs'), pairSchema, errors, (pair) => pair.id)
  return { pairs, documents: readDocuments(join(root, 'documents')), errors }
}
