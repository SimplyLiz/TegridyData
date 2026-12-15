/**
 * Titel einer Fassung: ihr eigener Dateiname ohne Endung. Die Quelle selbst behält den Titel ihrer
 * ersten Datei, „Richtlinie v2“ hieße sonst überall „Richtlinie v1“.
 */
export const fileTitle = (fileName: string): string => fileName.replace(/(?<=.)\.[^.]+$/, '')
