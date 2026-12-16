/** Kleine Bestände für die Tests von Schritt 6. */
import { splitPassages } from '../passages/split.ts'
import type { RelateClaim, RelateDocument } from './candidates.ts'

export interface TestClaim extends Partial<RelateClaim> {
  /** Steht genau einmal im Dokument. */
  quote: string
}

export function testDocument(
  id: string,
  text: string,
  claims: TestClaim[] = [],
  { title = id, date = null }: { title?: string; date?: string | null } = {},
): { id: string; document: RelateDocument; claims: RelateClaim[] } {
  const passages = splitPassages(text, 'md')
  return {
    id,
    document: { title, date, text, passages },
    claims: claims.map(({ quote, ...fields }, i) => {
      const start = text.indexOf(quote)
      const passage = passages.find((p) => p.start <= start && start < p.end)
      if (start < 0 || !passage) throw new Error(`„${quote}“ fehlt in ${id}`)
      return {
        id: `${id}${i + 1}`,
        documentTextId: id,
        passageStart: passage.start,
        start,
        end: start + quote.length,
        subject: 'Lampe',
        attribute: 'Leistung',
        value: 'Wert',
        unit: null,
        basis: null,
        negated: false,
        modality: 'gilt',
        scope: null,
        period: null,
        supported: 'ungeprüft',
        ...fields,
      }
    }),
  }
}

export type TestDocument = ReturnType<typeof testDocument>

export const documentsOf = (list: readonly TestDocument[]) =>
  new Map(list.map((d) => [d.id, d.document]))

/** Kennungen aus der Eingabe der Gegenprüfung, für `current`. */
export function labelsIn(user: string): [string, string] {
  const [, first = '', second = ''] = /^### Kennungen .*\n(.+)\n(.+)$/m.exec(user) ?? []
  return [first, second]
}

interface TestResult {
  candidate: number
  kind: string
}

/** Einordnung in der Form, die das Modell liefert: „ohne Bezug“ steht nur als Nummer da. */
export const classified = <T extends TestResult>(all: readonly T[]) => ({
  unrelated: all.filter((r) => r.kind === 'ohne Bezug').map((r) => r.candidate),
  results: all.filter((r) => r.kind !== 'ohne Bezug'),
})
