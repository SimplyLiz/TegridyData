import type { FileKind } from '../../../src/shared/api.ts'

const labels: Record<FileKind, string> = { pdf: 'PDF', docx: 'DOCX', md: 'Markdown', txt: 'TXT' }

export const kindLabel = (kind: FileKind): string => labels[kind]

export const supportedKinds = 'PDF, DOCX, Markdown und TXT'

/** Für `accept`: Endungen und MIME-Typen, weil Systeme Markdown unterschiedlich melden. */
export const acceptedFiles = [
  '.pdf',
  '.docx',
  '.md',
  '.markdown',
  '.txt',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/markdown',
  'text/plain',
].join(',')

export const isSupported = (fileName: string): boolean =>
  /\.(pdf|docx|md|markdown|txt)$/i.test(fileName)
