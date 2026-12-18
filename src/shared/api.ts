/** Vertrag zwischen Server und Oberfläche. Nur Typen. */
import type { AnswerKnowledge } from './knowledge.ts'

export type FileKind = 'txt' | 'md' | 'docx' | 'pdf'

export type ImportStep = 'registrieren' | 'lesen' | 'zerlegen' | 'indexieren'
export type ImportStatus = 'wartet' | 'laeuft' | 'durchsuchbar' | 'fehler'

export interface ImportView {
  status: ImportStatus
  /** Schritt, der gerade läuft, als Nächstes ansteht oder gescheitert ist. */
  step: ImportStep
  /** Fortschritt innerhalb des Schritts, z. B. eingebettete Passagen. */
  done: number
  total: number
  /** Für Menschen lesbar, ohne Interna. */
  error: string | null
  /** false, wenn die Datei selbst das Problem ist: Wiederholen ergäbe denselben Fehler. */
  retryable: boolean
}

export interface VersionView {
  id: string
  fileName: string
  kind: FileKind
  createdAt: string
  selected: boolean
  /** null, bis Schritt „lesen“ fertig ist. */
  documentTextId: string | null
  /** Seiten ab 1 ohne lesbaren Text. Sie werden nicht durchsucht. Nur bei PDF. */
  pagesWithoutText: number[]
  import: ImportView
}

/** Die Quelle sieht nach einer neuen Fassung einer älteren Quelle desselben Notebooks aus. */
export interface VersionSuggestion {
  sourceId: string
  title: string
  reason: 'name' | 'inhalt'
}

export interface SourceView {
  id: string
  title: string
  /** Offener Vorschlag, bis der Nutzer ihn annimmt oder ablehnt. Sonst null. */
  suggestion: VersionSuggestion | null
  /** Neueste zuerst. */
  versions: VersionView[]
}

export interface NotebookView {
  id: string
  name: string
  revision: number
  sources: SourceView[]
}

/** Rechteck in PDF-Punkten bei Skalierung 1, Ursprung oben links, Seitendrehung schon angewendet. */
export interface TextBox {
  /** Seite ab 1. */
  page: number
  /** Halboffen [start, end) in UTF-16-Einheiten des Dokumenttexts. */
  start: number
  end: number
  x: number
  y: number
  width: number
  height: number
}

export interface PageSize {
  width: number
  height: number
}

export interface DocumentTextView {
  id: string
  versionId: string
  title: string
  kind: FileKind
  text: string
  /** Nur bei PDF gefüllt. Aufsteigend nach `start`, ohne Überlappung. */
  boxes: TextBox[]
  pages: PageSize[]
}

export interface CitationView {
  id: string
  title: string
  /** Bleibt nach dem Löschen der Quelle. null nur bei Altbestand, der vorher gelöscht wurde. */
  kind: FileKind | null
  /** null, wenn die Quelle gelöscht wurde. */
  documentTextId: string | null
  start: number
  end: number
  quoted: string
  page: number | null
}

/** Ein Textstück mit seinen Belegen. Ohne Belege gilt es als unbelegt. */
export interface AnswerSegment {
  text: string
  citations: CitationView[]
  /** Das Modell hat hier ein Zitat geliefert, das die Prüfung nicht bestanden hat. */
  invalidCitation: boolean
}

/** Regel 3: `leer` (keine durchsuchbare Quelle gewählt) ist etwas anderes als `fehler`. */
export type SearchStatus = 'ok' | 'teilweise' | 'leer' | 'fehler'
export type AnswerStatus = 'wird_erzeugt' | 'wird_geprueft' | 'fertig' | 'unvollstaendig'

export interface ChatView {
  id: string
  notebookId: string
  /** null, solange hier nichts gefragt wurde. Danach die erste Frage, bis jemand umbenennt. */
  name: string | null
}

export interface AnswerView {
  id: string
  question: string
  segments: AnswerSegment[]
  searchStatus: SearchStatus
  status: AnswerStatus
  /** Grund bei `unvollstaendig`, sonst null. */
  error: string | null
  /** Name des Antwortmodells. `fundstellen` heißt: kein Sprachmodell, nur wörtliche Treffer. */
  model: string
  /** Revision des Notebooks, auf der die Antwort beruht. */
  revision: number
  createdAt: string
  /** Fehlt, solange der Server die Wissensfunktionen nicht liefert. */
  knowledge?: AnswerKnowledge
}

/** SSE: `event` ist `type`, `data` das ganze Objekt als JSON. Letztes Ereignis ist immer `final`. */
export type AnswerStreamEvent =
  | { type: 'start'; answer: AnswerView }
  | { type: 'text'; text: string }
  | { type: 'status'; status: AnswerStatus }
  | { type: 'final'; answer: AnswerView }

export interface SessionView {
  loggedIn: boolean
  /** null, wenn niemand angemeldet ist. */
  user: { name: string; admin: boolean } | null
  /** null, wenn niemand angemeldet ist. */
  dataFlow: DataFlow | null
}

/**
 * Wohin Inhalte gehen. `eigen`: ein Modellserver, den der Betreiber selbst eingestellt hat, etwa
 * Ollama. null: Dafür ist kein Modell eingerichtet.
 */
export interface DataFlow {
  /** Bekommt Dokumenttexte und Suchfragen. */
  search: 'openai' | 'eigen'
  /** Bekommt Fragen, Chatverlauf und gefundene Textstellen. */
  answers: 'anthropic' | 'eigen' | null
  /** Bekommt ganze Dokumente. */
  knowledge: 'anthropic' | 'eigen' | null
}

/** Jede Antwort mit Status ab 400. */
export interface ApiError {
  error: string
}

/** Wer die Demo betreibt. Kommt aus der Server-Umgebung, nie aus dem Repository. */
export interface Operator {
  name: string
  /** Mehrzeilig, eine Zeile je Eintrag. */
  address: string
  email: string
  /** Name und Anschrift des Hosters, Freitext. */
  hoster: string
}

/** Öffentlich, ohne Sitzung: Grundlage für Impressum und Datenschutzerklärung. */
export interface LegalView {
  /** null, wenn der Betreiber nichts eingetragen hat (lokaler Lauf). */
  operator: Operator | null
  dataFlow: DataFlow
}
