import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'
import { slug, text } from './schema.ts'

/** Demo-Ablauf über ein zusammenhängendes Dokumentenpaket. Kein Teil der 60 Messfälle. */
export const NOVARA_DIR = join(import.meta.dirname, '../demo/novara')

const document = z.string().regex(/^\d{2}$/)
const expect = z.strictObject({
  conflicts: z.array(
    z.strictObject({
      documents: z.tuple([document, document]),
      status: z.enum(['offen', 'aufgelöst']),
      /** Dokument, dessen Aussage nach der Klärung gilt. */
      preferred: document.optional(),
      /**
       * Darf fehlen, zählt aber nicht als weiterer Konflikt. Für sachlich richtige Nebenpaare: 08 hebt
       * BR-041 auf, das Modell setzt dessen Verbindlichkeit (03) dagegen.
       */
      optional: z.boolean().optional(),
    }),
  ),
  /** Wissens-Diff der hochgeladenen Fassung. Fehlt, wenn der Schritt nichts hochlädt. */
  diff: z.enum(['leer', 'nicht leer']).optional(),
  /** Frühere Fragen, deren Antwort jetzt als überholt gekennzeichnet sein muss. */
  outdated: z.array(slug).default([]),
})

export const novaraSchema = z.strictObject({
  documents: z.record(document, text),
  /** Bauen aufeinander auf, die Reihenfolge gehört zum Test. */
  steps: z.array(
    z.strictObject({
      id: slug,
      action: z.discriminatedUnion('type', [
        z.strictObject({
          type: z.enum(['hochladen', 'abwählen', 'anwählen']),
          documents: z.array(document).min(1),
        }),
        z.strictObject({
          type: z.literal('neue Fassung'),
          documents: z.tuple([document]),
          of: document,
        }),
      ]),
      expect,
      questions: z.array(
        z.strictObject({
          id: slug,
          question: text,
          status: z.enum(['beantwortet', 'widerspruch', 'keine-antwort']),
          answer: text,
          /** Jede Gruppe muss vorkommen, je Gruppe genügt eine Schreibweise. */
          facts: z.array(z.array(text).min(1)),
          evidence: z.array(z.strictObject({ document, quote: text })),
        }),
      ),
    }),
  ),
  /** Andere Importreihenfolgen, jeweils in einem leeren Notebook. */
  orders: z.array(z.strictObject({ id: slug, upload: z.array(document).min(1), expect })),
})

export type NovaraSuite = z.infer<typeof novaraSchema>

export function loadNovara(): NovaraSuite {
  return novaraSchema.parse(JSON.parse(readFileSync(join(NOVARA_DIR, 'suite.json'), 'utf8')))
}
