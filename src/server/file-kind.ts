import { unzipSync } from 'fflate'
import type { FileKind } from '../shared/api.ts'

/** Steuerzeichen, die in Text nicht vorkommen. Tab, Zeilen- und Seitenumbruch sind erlaubt. */
function isBinary(byte: number): boolean {
  return byte < 0x20 && !(byte >= 0x09 && byte <= 0x0d)
}

/** Liest nur das Inhaltsverzeichnis des Archivs, entpackt wird nichts. */
function containsWord(zip: Uint8Array): boolean {
  let found = false
  try {
    unzipSync(zip, {
      filter({ name }) {
        found ||= /^word\/document[^/]*\.xml$/.test(name)
        return false
      },
    })
  } catch {
    return false
  }
  return found
}

/**
 * Dateityp am Inhalt, nicht an der Endung. Ob Text gültiges UTF-8 ist, prüft der Extractor.
 * Eine `.pdf` oder `.docx` ohne passenden Inhalt ist kein Text, sondern kaputt. Ein Archiv mit
 * der Endung `.docx` geht auch beschädigt an den Extractor, der den Grund nennen kann.
 * Dasselbe gilt für OLE-Container: So sehen Word-Dateien mit Passwort und alte `.doc` aus.
 * Markdown ist am Inhalt nicht zu erkennen, dort entscheidet die Endung.
 */
export function detectKind(bytes: Uint8Array, fileName: string): FileKind | null {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 5))
  if (start === '%PDF-') return 'pdf'
  if (start.startsWith('PK\x03\x04')) {
    return /\.docx$/i.test(fileName) || containsWord(bytes) ? 'docx' : null
  }
  if (start.startsWith('\xd0\xcf\x11\xe0')) return /\.docx$/i.test(fileName) ? 'docx' : null
  if (/\.(pdf|docx)$/i.test(fileName) || bytes.some(isBinary)) return null
  return /\.(md|markdown)$/i.test(fileName) ? 'md' : 'txt'
}
