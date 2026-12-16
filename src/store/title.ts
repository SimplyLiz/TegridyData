import { fileTitle } from '../shared/title.ts'

/**
 * Spalten für `titleOfVersion`, mit `source_version v` und `source s` in der Abfrage. Eine Quelle
 * behält den Titel ihrer ersten Fassung. Spätere heißen nach ihrer eigenen Datei, „Richtlinie v2“
 * hieße sonst überall „Richtlinie v1“. Der Suchindex nimmt bewusst weiter den Titel der Quelle.
 */
export const VERSION_TITLE = `s.title, CASE WHEN EXISTS (
  SELECT 1 FROM source_version o WHERE o.source_id = v.source_id AND o.seq < v.seq
) THEN v.file_name END AS later_file`

export const titleOfVersion = (row: Record<string, unknown>): string =>
  typeof row.later_file === 'string' ? fileTitle(row.later_file) : (row.title as string)
