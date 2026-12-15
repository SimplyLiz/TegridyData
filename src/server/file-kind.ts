import type { FileKind } from '../shared/api.ts'

/** Steuerzeichen, die in Text nicht vorkommen. Tab, Zeilen- und Seitenumbruch sind erlaubt. */
function isBinary(byte: number): boolean {
  return byte < 0x20 && !(byte >= 0x09 && byte <= 0x0d)
}

/**
 * Dateityp am Inhalt, nicht an der Endung. Ob Text gültiges UTF-8 ist, prüft der Extractor.
 * Eine `.pdf` ohne PDF-Inhalt ist kein Text, sondern kaputt.
 */
export function detectKind(bytes: Uint8Array, fileName: string): FileKind | null {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 5)) === '%PDF-') return 'pdf'
  if (/\.pdf$/i.test(fileName) || bytes.some(isBinary)) return null
  return 'txt'
}
