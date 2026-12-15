import type { SourceView, VersionView } from '../../../src/shared/api.ts'

/**
 * Der Server kennt als Titel nur den Dateinamen ohne Endung. Laufnummern und Unterstriche aus der
 * Ablage gehören nicht in einen Titel: „03_Vorstandsbeschluss_BR-041“ wird „Vorstandsbeschluss BR-041“.
 */
export function displayTitle(title: string): string {
  const spaced = title.replace(/_+/g, ' ').trim()
  if (spaced === title) return title
  return spaced.replace(/^\d{1,3}\s+(?=\S)/, '') || title
}

/** Dateiname ohne Endung, so wie ihn der Server als Titel der ersten Fassung festhält. */
export const fileTitle = (fileName: string) => fileName.replace(/(?<=.)\.[^.]+$/, '')

export const versionTitle = ({ fileName }: Pick<VersionView, 'fileName'>) =>
  displayTitle(fileTitle(fileName))

/** Titel zu einer Stelle in einem Dokumenttext, etwa einem Beleg oder einer Aussage. */
export type TitleOf = (place: { documentTextId: string | null; title: string }) => string

/**
 * Eine Quelle behält den Titel ihrer ersten Datei. Gezeigt wird deshalb der Name der Datei, aus der
 * die Stelle stammt. Nur wenn es die Fassung nicht mehr gibt, bleibt der mitgelieferte Titel.
 */
export function titlesOf(sources: readonly SourceView[]): TitleOf {
  const titles = new Map<string, string>()
  for (const version of sources.flatMap((source) => source.versions))
    if (version.documentTextId) titles.set(version.documentTextId, versionTitle(version))
  return ({ documentTextId, title }) => titles.get(documentTextId ?? '') ?? displayTitle(title)
}
