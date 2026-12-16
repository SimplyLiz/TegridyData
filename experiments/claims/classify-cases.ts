/** Vier Einordnungen aus dem Stress Pack: zwei übersehene Konflikte, vier Kontrollpaare ohne Bezug. */
import { DatabaseSync } from 'node:sqlite'
import type { RelateClaim, RelateDocuments } from '../../src/claims/candidates.ts'
import { ClaimStore } from '../../src/store/claims.ts'
import type { ClassifyCase } from './diagnose.ts'

const MAX = 10

/** Titel wie in der Datenbank. Kontrolle ist die Regel für eine andere Kategorie derselben Familie. */
const CASES = [
  {
    id: 'atlas',
    code: 'DG-09',
    register: 'Registerübersicht_Atlas_ATLREG',
    conflict: 'Archivkonzept_Auditprotokolle_DA270105',
    control: 'Atlas_Ergänzende_Betriebsregel_ATL2701X',
  },
  {
    id: 'mosaik',
    code: 'FI-28',
    register: 'Registerübersicht_Mosaik_MOSREG',
    conflict: 'Mosaik_Freigabehandbuch_FA270109',
    control: 'Mosaik_Ergänzende_Betriebsregel_MOS2701X',
  },
  {
    id: 'fjord',
    code: 'LG-63',
    register: 'Registerübersicht_Fjord_FJOREG',
    conflict: null,
    control: 'Fjord_Ergänzende_Betriebsregel_FJO2701X',
  },
  {
    id: 'nimbus',
    code: 'BC-17',
    register: 'Registerübersicht_Nimbus_NIMREG',
    conflict: null,
    control: 'Nimbus_Ergänzende_Betriebsregel_NIM2701X',
  },
]

/**
 * Die Kandidaten sind die ersten zehn gespeicherten Vergleiche der Aussage. Fehlt ein Paar darunter,
 * ersetzt es den letzten davon: Die Zahl der Kandidaten bleibt gleich. Öffnet nur lesend.
 */
export function classifyCases(path: string): ClassifyCase[] {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const store = new ClaimStore(db)
    const runs = db
      .prepare(
        `SELECT k.id AS run, s.title AS title, s.notebook_id AS notebook FROM knowledge_run k
         JOIN document_text d ON d.id = k.document_text_id
         JOIN source_version v ON v.id = d.version_id JOIN source s ON s.id = v.source_id`,
      )
      .all() as { run: string; title: string; notebook: string }[]
    const notebook = runs[0]?.notebook
    if (!notebook) throw new Error('Kein Lauf in der Datenbank')
    const claims = runs.flatMap(({ run, title }) =>
      store
        .claimsOfRun(run)
        .map((c) => ({ title, claim: { ...c, supported: 'ungeprüft' } as RelateClaim })),
    )
    const documents: RelateDocuments = new Map(
      store
        .documents(notebook)
        .map(({ documentTextId, title, text }) => [
          documentTextId,
          { title, date: null, text, passages: store.passages(documentTextId) },
        ]),
    )
    const byId = new Map(claims.map(({ claim }) => [claim.id, claim]))
    const compared = db.prepare(
      'SELECT a_id AS a, b_id AS b FROM relation WHERE a_id = ?1 OR b_id = ?1 ORDER BY seq',
    )
    return CASES.map(({ id, code, register, conflict, control }) => {
      const claim = claims.find(
        ({ claim: c }) =>
          c.subject === `Regelobjekt ${code}` && c.attribute === 'verbindlicher Wert',
      )?.claim
      if (!claim) throw new Error(`Aussage zu ${code} fehlt`)
      // Die Hauptregel jedes Dokuments ist die einzige Aussage mit „gilt … ab dem 1. Januar 2027“ und Wert.
      const ruleOf = (title: string): RelateClaim => {
        const found = claims.filter(({ title: t, claim: c }) => {
          const quote = documents.get(c.documentTextId)?.text.slice(c.start, c.end) ?? ''
          return t === title && quote.startsWith('Für ') && /\d/.test(c.value)
        })
        if (found.length !== 1 || !found[0]) {
          throw new Error(`${title}: ${found.length} Aussagen mit Wert`)
        }
        return found[0].claim
      }
      const targets: ClassifyCase['targets'] = [
        ...(conflict
          ? [
              {
                pairId: `${id}-konflikt`,
                claimId: ruleOf(conflict).id,
                expected: 'Konflikt' as const,
              },
            ]
          : []),
        { pairId: `${id}-kontrolle`, claimId: ruleOf(control).id, expected: 'ohne Bezug' as const },
      ]
      const wanted = new Set(targets.map((t) => t.claimId))
      const before = compared
        .all(claim.id)
        .map((row) => String(row.a === claim.id ? row.b : row.a))
        .slice(0, MAX)
      const fillers = before.filter((other) => !wanted.has(other)).slice(0, MAX - wanted.size)
      const candidates = [...fillers, ...wanted].map((other) => {
        const found = byId.get(other)
        if (!found) throw new Error(`Aussage ${other} fehlt`)
        return found
      })
      const [documentTextId, document] =
        [...documents].find(([, { title }]) => title === register) ?? []
      const passage = document?.passages.find(({ start, end }) =>
        document.text.slice(start, end).includes(`Das Regelobjekt ${code} bezeichnet`),
      )
      if (!documentTextId || !passage) throw new Error(`Registerpassage zu ${code} fehlt`)
      return {
        id,
        claim,
        candidates,
        targets,
        documents,
        register: { documentTextId, passageStart: passage.start },
      }
    })
  } finally {
    db.close()
  }
}
