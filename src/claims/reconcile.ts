/** Anschluss für Schritt 6 aus 5.3. Die Umsetzung ist ohne Datenbank, die Warteschlange liefert alles. */
import type { StructuredModel } from '../model/structured.ts'
import type { Passage } from '../passages/split.ts'
import type { Reconciliation, StoredClaim, StoredRelation } from '../store/claims.ts'
import type { ClaimDocument } from './extract.ts'

/** Ganzer Text samt Titel und Dokumentanfang: Klarstellungen nennen oft nur das Aktenzeichen. */
export interface ReconcileDocument extends ClaimDocument {
  sourceId: string
  versionId: string
  /** Sortiert, dieselbe Zerlegung wie bei den Aussagen: `passageStart` ist der Beginn einer davon. */
  passages: readonly Passage[]
  /**
   * Gerade ausgewählt. Belegstellen gelten nur, solange ihre Fassung ausgewählt ist. Gibt es eine
   * Stelle in mehreren Fassungen, gehört deshalb die ausgewählte in die Relation.
   */
  active: boolean
}

export interface ReconcileInput {
  claim: StoredClaim
  /**
   * Alle schon abgeglichenen Aussagen des Notebooks, ohne `claim`, auch aus abgewählten und älteren
   * Fassungen. Aussagen der vorigen Fassung derselben Quelle (`sourceId`) gehören immer verglichen:
   * Von `gleich` oder nicht hängt der Wissens-Diff ab.
   */
  stock: readonly StoredClaim[]
  /** Relationen zwischen Aussagen aus `stock` und `claim`. Was hier steht, ist schon verglichen. */
  relations: readonly StoredRelation[]
  /** Nach `documentTextId`, enthält die Dokumente aller Aussagen und alle ohne Aussagen. */
  documents: ReadonlyMap<string, ReconcileDocument>
  /** Kosinus der Passagenvektoren, null ohne Vektor. */
  similarity: (
    a: { documentTextId: string; passageStart: number },
    b: { documentTextId: string; passageStart: number },
  ) => number | null
}

export interface Reconciler {
  /** Stand von Prompts und Schemas. Ändert er sich, werden alle Dokumente neu erschlossen. */
  readonly version: string
  /**
   * Alles, was der Abgleich dieser einen Aussage ergibt, auch Klärungen zwischen anderen Aussagen.
   * Aufrufe nur über `model`: Es wartet auf laufende Fragen, lässt einen Aufruf zur Zeit zu und
   * misst den Verbrauch. `usage` fehlt deshalb im Ergebnis. Wirft weiter, was `model` wirft.
   */
  reconcile(
    input: ReconcileInput,
    model: StructuredModel,
    signal: AbortSignal,
  ): Promise<Omit<Reconciliation, 'usage'>>
}
