import * as z from 'zod'
import { documentPath, slug, text } from '../schema.ts'

export const PAIR_KINDS = ['layout', 'tippfehler', 'ueberschrift', 'inhalt'] as const
export type PairKind = (typeof PAIR_KINDS)[number]

/** Wörtlich und im jeweiligen Dokument eindeutig. Positionen berechnet der Code daraus. */
const quote = z.string().min(1)

const change = z.discriminatedUnion('type', [
  z.strictObject({ id: slug, type: z.literal('neu'), new: quote, note: text }),
  z.strictObject({
    id: slug,
    type: z.literal('geändert'),
    old: quote,
    new: quote,
    /** Überschriftenzeilen, wenn sich der Geltungsbereich ändert und nicht der Wortlaut. */
    scope: z.strictObject({ old: quote, new: quote }).optional(),
    note: text,
  }),
  z.strictObject({ id: slug, type: z.literal('entfallen'), old: quote, note: text }),
])

/** Scheinänderung: Diese Stelle darf keinen Eintrag im Diff erzeugen. */
const unchanged = z.strictObject({
  id: slug,
  reason: z.enum([
    'unverändert',
    'layout',
    'tippfehler',
    'umformuliert',
    'verschoben',
    /** Datum oder Nummer der Fassung selbst, siehe 5.4: Dokumentversion ist nicht Wissensversion. */
    'dokumentstand',
  ]),
  old: quote,
  new: quote,
  note: text,
})

export const pairSchema = z.strictObject({
  id: slug,
  kind: z.enum(PAIR_KINDS),
  title: text,
  documents: z.strictObject({ old: documentPath, new: documentPath }),
  /** Vollständig: Jeder weitere Eintrag im Diff ist falsch. Leer heißt, der Diff muss leer sein. */
  changes: z.array(change),
  /** Stellen, an denen ein falscher Eintrag besonders naheliegt. */
  unchanged: z.array(unchanged).min(1),
  /** Was das Paar schwierig macht. */
  note: text,
})

export type DiffPair = z.infer<typeof pairSchema>
