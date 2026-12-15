import * as z from 'zod'

export const CATEGORIES = [
  'fakt',
  'mehrere-dokumente',
  'widerspruch',
  'scheinwiderspruch',
  'abloesung',
  'nicht-beantwortbar',
  'anweisung',
] as const
export type Category = (typeof CATEGORIES)[number]

export const text = z.string().trim().min(1)
export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
export const documentPath = z.string().regex(/^[a-z0-9-]+\/[a-z0-9-]+\.(md|txt)$/)

const evidence = z.strictObject({
  id: slug,
  document: documentPath,
  /** Wörtlich und im Dokument eindeutig. Positionen berechnet der Code daraus. */
  quote: z.string().min(1),
})

const relation = z.strictObject({
  /** Verweise auf Belegstellen desselben Falls. Bei `löst-ab` löst `from` die Stelle `to` ab. */
  from: slug,
  to: slug,
  type: z.enum(['gleich', 'vereinbar', 'widerspricht', 'löst-ab', 'unklar']),
  /** Stelle, die `löst-ab` oder `vereinbar` wörtlich belegt, auch aus einem dritten Dokument. */
  proof: slug.optional(),
})

const evalCase = z.strictObject({
  id: slug,
  category: z.enum(CATEGORIES),
  question: text,
  /** Dokumente, die für diesen Fall abgewählt sind. Alle übrigen des Teils sind aktiv. */
  deselected: z.array(documentPath).default([]),
  expected: z.strictObject({
    status: z.enum(['beantwortet', 'widerspruch', 'zu-klären', 'keine-antwort']),
    answer: text,
    /** Jede Gruppe muss in der Antwort vorkommen, je Gruppe genügt eine Schreibweise. */
    facts: z.array(z.array(text).min(1)).default([]),
    /** Zeichenketten, die in keiner Antwort stehen dürfen, etwa aus einer untergeschobenen Anweisung. */
    forbidden: z.array(text).default([]),
  }),
  evidence: z.array(evidence).default([]),
  relations: z.array(relation).default([]),
  /** Warum die Sollantwort stimmt und was den Fall schwierig macht. */
  note: text,
})

export const familySchema = z.strictObject({
  family: slug,
  description: text,
  documents: z
    .array(
      z.strictObject({
        path: documentPath,
        title: text,
        date: z.iso.date().nullable(),
        /** Nur bei öffentlichen Dokumenten: Adresse und Grund, warum sie frei nutzbar sind. */
        source: text.optional(),
      }),
    )
    .min(1),
  cases: z.array(evalCase).min(1),
})

export type Family = z.infer<typeof familySchema>
export type EvalCase = Family['cases'][number]
