import { ExtractError, type Extractor } from './extract.ts'

/** UTF-8 streng. Ein BOM gehört zur Kodierung, nicht zum Text, und fällt weg; sonst bleibt alles gleich. */
export const txtExtractor: Extractor = {
  kind: 'txt',
  parser: 'txt-1',
  async extract(bytes) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      return { text, boxes: [], pages: [], pagesWithoutText: [] }
    } catch {
      throw new ExtractError(
        'Die Datei ist kein gültiger UTF-8-Text. Bitte als UTF-8 speichern und erneut hochladen.',
      )
    }
  },
}
