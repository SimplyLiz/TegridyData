export type EmbedKind = 'passage' | 'frage'

export interface Embedder {
  /** Modellname; gehört zu jedem gespeicherten Vektor. */
  readonly model: string
  /** Ein Vektor je Text, in derselben Reihenfolge. */
  embed(texts: string[], kind: EmbedKind): Promise<Float32Array[]>
}
