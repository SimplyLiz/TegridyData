/** Vertrag zwischen Server und Oberfläche für Phase 3. Nur Typen. Routen: docs/architecture/phase-3.md */
import type { Modality, State, Supported } from '../claims/state.ts'
import type { FileKind } from './api.ts'

export type KnowledgeStep = 'erschliessen' | 'abgleichen'
export type KnowledgeStatus = 'wartet' | 'laeuft' | 'fertig' | 'fehler'

/** Erschließen einer Fassung. Läuft nach dem Import, das Dokument ist dann schon durchsuchbar. */
export interface KnowledgeRunView {
  versionId: string
  step: KnowledgeStep
  status: KnowledgeStatus
  /** Passagen beim Erschließen, Aussagen beim Abgleichen. */
  done: number
  total: number
  error: string | null
  retryable: boolean
  /** Bisherige Rechenzeit des Modells. */
  durationMs: number
}

/** Wörtliche Stelle im Original. */
export interface PlaceView {
  sourceId: string
  versionId: string
  documentTextId: string
  title: string
  kind: FileKind
  page: number | null
  start: number
  end: number
  quoted: string
}

export interface ClaimView {
  id: string
  subject: string
  attribute: string
  value: string
  unit: string | null
  basis: string | null
  negated: boolean
  modality: Modality
  scope: string | null
  period: string | null
  supported: Supported
  place: PlaceView
  /** false: Die Fassung ist abgewählt. */
  active: boolean
  state: State
}

/**
 * `offen`: Vorrang nicht bestimmbar. `zu klären`: nur ein Hinweis auf eine verträgliche Lesart.
 * `aufgelöst`: durch eine Textstelle belegt. `entschieden`: vom Nutzer.
 */
export type ConflictStatus = 'offen' | 'zu klären' | 'aufgelöst' | 'entschieden'

export interface ConflictView {
  /** Aus den beiden Aussagen abgeleitet, bleibt gleich, wenn sich nur der Status ändert. */
  id: string
  status: ConflictStatus
  claims: [ClaimView, ClaimView]
  /** Aussage mit Vorrang, nur bei `aufgelöst` oder `entschieden`. null: beide gelten nebeneinander. */
  preferredId: string | null
  /** Klärungsfrage des Modells. */
  question: string | null
  /** Belegstellen der Auflösung, oft aus einem dritten Dokument. */
  evidence: PlaceView[]
  /** Gehen unverändert als `knownRelationIds` in eine Entscheidung. */
  relationIds: string[]
  decisionId: string | null
}

/** Festgehalten beim Entscheiden, damit sie auch lesbar bleibt, wenn es die Aussage nicht mehr gibt. */
export type ClaimSnapshot = Pick<
  ClaimView,
  'subject' | 'attribute' | 'value' | 'unit' | 'basis' | 'scope' | 'period'
> & { id: string; title: string; quoted: string }

export interface DecisionView {
  id: string
  kind: 'verworfen' | 'vorrang'
  /** Bei `vorrang` steht die bevorzugte Aussage vorn. */
  claims: [ClaimSnapshot, ClaimSnapshot]
  reason: string | null
  createdAt: string
  revoked: boolean
  /** null: nichts zu prüfen. Eine Entscheidung geht nie automatisch auf andere Aussagen über. */
  review: {
    cause: 'neue Relation' | 'Aussage ersetzt'
    /**
     * `neue Relation`: alle Konflikte, in denen die neuen Relationen stehen, auch aufgelöste.
     * `Aussage ersetzt`: offene Konflikte, für die sie gemeint sein könnte. Erst die Bestätigung
     * des Nutzers überträgt sie. Ihre `claims` stehen in der Reihenfolge der Entscheidung: vorn
     * die Nachfolgerin von `claims[0]`. Leer, wenn kein Gegenstück bekannt ist.
     */
    candidates: ConflictView[]
  } | null
}

export interface KnowledgeView {
  revision: number
  /** Letzter Lauf je Fassung. Ohne eingerichtetes Modell fehlen die offenen, sie gehen nicht weiter. */
  runs: KnowledgeRunView[]
  claims: ClaimView[]
  conflicts: ConflictView[]
  decisions: DecisionView[]
  /** false: Es ist kein Modell zum Erschließen eingerichtet. Etwas anderes als „keine Konflikte“. */
  available: boolean
}

export type DecisionRequest = {
  reason: string | null
  knownRelationIds: string[]
  /** Frühere Entscheidung, die der Nutzer hiermit erneut bestätigt. Sie wird dabei widerrufen. */
  replaces?: string
} & (
  | { kind: 'verworfen'; claimIds: [string, string] }
  | { kind: 'vorrang'; preferredId: string; otherId: string }
)

export type DiffKind =
  | 'neu'
  | 'geändert'
  | 'entfallen'
  | 'nicht erneut gefunden'
  | 'bestätigt'
  | 'widerspricht'
  | 'löst ab'
  | 'klärt'

export interface DiffEntry {
  kind: DiffKind
  before: ClaimView | null
  after: ClaimView | null
  /** Bei `widerspricht`, `löst ab` und `klärt`. */
  conflict: ConflictView | null
}

/** Was diese Fassung am Wissen ändert: Bestand ohne sie gegen Bestand mit ihr. Berechnet, nicht gespeichert. */
export interface KnowledgeDiffView {
  versionId: string
  title: string
  run: KnowledgeRunView | null
  /** Solange der Lauf nicht fertig ist, vorläufig. */
  entries: DiffEntry[]
  /** Antworten, deren zitierte Aussagen dadurch den Zustand gewechselt haben. */
  affectedAnswers: { answerId: string; chatId: string; question: string }[]
}

/** Zusatz je Antwort. */
export interface AnswerKnowledge {
  /** Konflikte, die zitierte oder gefundene Stellen betreffen, im heutigen Zustand. */
  conflicts: ConflictView[]
  /** `bestand`: Andere Fassungen sind ausgewählt als bei der Frage. `beleg`: Eine zitierte Aussage hat den Zustand gewechselt. */
  outdated: 'nein' | 'bestand' | 'beleg'
}
