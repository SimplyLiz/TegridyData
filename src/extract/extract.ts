import type { FileKind, PageSize, TextBox } from '../shared/api.ts'

export interface ExtractedText {
  /** Wird unverändert gespeichert. Absätze sind durch eine Leerzeile getrennt. */
  text: string
  boxes: TextBox[]
  pages: PageSize[]
  /** Seiten ab 1 ohne eigenen lesbaren Text, z. B. gescannte oder leere. */
  pagesWithoutText: number[]
}

export interface Extractor {
  readonly kind: FileKind
  /** Steht in `document_text.parser`. Ändert sich die Ausgabe, ändert sich dieser Wert. */
  readonly parser: string
  extract(bytes: Uint8Array): Promise<ExtractedText>
}

/** Fehler, dessen Meldung der Nutzer sehen darf. Wiederholen hilft nicht. */
export class ExtractError extends Error {
  override name = 'ExtractError'
}
