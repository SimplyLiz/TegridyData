import type { Extractor } from './extract.ts'
import { txtExtractor } from './txt.ts'

/** Gelesen wird wie TXT; die Überschriften wertet erst das Zerlegen in Passagen aus. */
export const mdExtractor: Extractor = { ...txtExtractor, kind: 'md', parser: 'md-1' }
