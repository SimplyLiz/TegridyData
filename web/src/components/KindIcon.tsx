import type { FileKind } from '../../../src/shared/api.ts'

const marks: Record<FileKind, string> = { pdf: 'PDF', docx: 'DOC', md: 'MD', txt: 'TXT' }

/** Blatt mit Kürzel. Der Dateityp steht daneben auch als Text oder im Namen der Schaltfläche. */
export function KindIcon({ kind }: { kind: FileKind }) {
  return (
    <svg className="kind-icon" data-kind={kind} viewBox="0 0 24 28" aria-hidden="true">
      <path d="M3 1.5h12.5L21 7v19.5H3z" />
      <path d="M15.5 1.5V7H21" />
      <text x="12" y="20" textAnchor="middle">
        {marks[kind]}
      </text>
    </svg>
  )
}
