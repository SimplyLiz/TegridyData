/** Feste Paare für den Vergleich der Gegenprüfung: Konflikte aus Lauf 3 und dem Stress Pack, dazu evals/. */
import { DatabaseSync } from 'node:sqlite'
import type { Split } from '../../evals/load.ts'
import {
  type PassageRef,
  type RelateClaim,
  type RelateDocuments,
  type Similarity,
  selectPlaces,
} from '../../src/claims/candidates.ts'
import type { RelationKind } from '../../src/claims/state.ts'
import { cosine } from '../../src/search/search.ts'
import { ClaimStore } from '../../src/store/claims.ts'
import { allCases } from '../variants/format.ts'
import { covers } from './evaluate.ts'
import type { RelateInput } from './relate-format.ts'

/** `strittig`: Beides ist vertretbar, das Paar zählt in keiner Summe mit. */
export type ExpectedKind = RelationKind | 'strittig'

export interface CheckCase {
  id: string
  origin: 'lauf3' | 'stress' | 'gelabelt'
  expected: { kind: ExpectedKind; winner: string | null }
  note: string
  claims: [RelateClaim, RelateClaim]
  documents: RelateDocuments
  refs: PassageRef[]
  /** Klärende Stelle laut Fallsatz. Fehlt sie in der Eingabe, kann kein Modell die Ablösung belegen. */
  proof: string | null
}

export interface Pairs {
  pairs: CheckCase[]
  /** Nie still weglassen: Ein fehlendes Paar ließe das Ergebnis besser aussehen. */
  unmatched: { id: string; reason: string }[]
}

/**
 * Mehrere Aussagen haben dasselbe Zitat. Von Hand gewählt ist das Merkmal, das der Fall meint, für
 * `results/2026-12-15T23-33-38.044Z.jsonl`. Schlüssel: Fall/Beleg.
 */
const ATTRIBUTES: Record<string, string> = {
  'homeoffice-monitor/auf-antrag': 'Bereitstellung eines zweiten Monitors',
  'homeoffice-erreichbarkeit-linz/kassel': 'Erreichbarkeitszeitraum',
  'preise-standardpreis-offen/preis-62': 'Preis',
  'preise-standardpreis-geklaert/preis-62': 'Preis',
  'produkt-verfluessiger/vierteljaehrlich': 'Reinigungsintervall',
  'reise-hotel-teilabloesung/drei-staedte': 'Höhe',
  'reise-hotel-teilabloesung/richtlinie': 'Höchstbetrag',
  'reise-bahnklasse/zweite-klasse': 'Klassenstufe',
  'service-premium-anfahrt/vier-stunden': 'Reaktionszeit im Premium-Vertrag',
  'service-bestellschluss/lieferuebersicht': 'Eingangszeitpunkt für Versand am selben Tag',
  'service-hotline-juli/sommer': 'Besetzungszeit am Tag',
}

/**
 * Die klärenden Stellen wählt die Suche ohne Embeddings aus: So sehen alle Modelle dieselbe Eingabe,
 * und der Versuch braucht kein Ollama. Im Fall abgewählte Dokumente fehlen.
 */
export function labelledPairs(
  split: Split,
  input: RelateInput,
  attributes: Readonly<Record<string, string>> = ATTRIBUTES,
): Pairs {
  const result: Pairs = { pairs: [], unmatched: [] }
  for (const c of allCases(split)) {
    const documents = new Map([...input.documents].filter(([path]) => !c.deselected.includes(path)))
    const evidence = new Map(c.evidence.map((e) => [e.id, e]))
    const find = (id: string): RelateClaim | string => {
      const spot = evidence.get(id)
      const text = spot && documents.get(spot.document)?.text
      const start = text?.indexOf(spot?.quote ?? '') ?? -1
      if (!spot || start < 0) return `${id}: Beleg nicht im Dokument`
      const range = { start, end: start + spot.quote.length }
      const all = input.claims.filter(
        (claim) => claim.documentTextId === spot.document && covers(claim, range),
      )
      if (all.length === 0) return `${id}: keine erschlossene Aussage an dieser Stelle`
      if (all.length === 1 && all[0]) return all[0]
      const chosen = all.filter((claim) => claim.attribute === attributes[`${c.id}/${id}`])
      if (chosen.length === 1 && chosen[0]) return chosen[0]
      const names = all.map((claim) => `„${claim.attribute}“`).join(', ')
      return `${id}: mehrere Aussagen an dieser Stelle, keine davon ausgewählt: ${names}`
    }
    for (const { from, to, type, proof } of c.relations) {
      const id = c.relations.length === 1 ? c.id : `${c.id}/${from}-${to}`
      const [a, b] = [find(from), find(to)]
      if (typeof a === 'string' || typeof b === 'string') {
        const reason = [a, b].filter((side) => typeof side === 'string').join('; ')
        result.unmatched.push({ id, reason })
        continue
      }
      const kind = type === 'löst-ab' ? 'löst ab' : type
      result.pairs.push({
        id,
        origin: 'gelabelt',
        expected: { kind, winner: kind === 'löst ab' ? a.id : null },
        note: c.category,
        claims: [a, b],
        documents,
        refs: selectPlaces([a, b], documents),
        proof: (proof && evidence.get(proof)?.quote) || null,
      })
    }
  }
  return result
}

/**
 * Urteil über die neun Konfliktrelationen aus Lauf 3, siehe docs/checks/2026-12-16-novara-problems.md.
 * Schlüssel ist die ID der Relation. Einige Paare kommen zweimal vor, vor und nach der Klarstellung.
 */
export const RUN3: Record<string, Expectation> = {
  '5fdb78b2-3e6d-4003-9421-78bbf06f60e2': { kind: 'ohne Bezug', note: 'Betrag gegen Zeitraum' },
  '031fc5e3-c2da-452c-a1f9-10463166e52e': { kind: 'widerspricht', note: '54 gegen 62 Euro, offen' },
  '42725097-db2b-4a21-91c2-ca084a51b4e6': { kind: 'ohne Bezug', note: 'gleicher Wert' },
  '5f13ab47-7778-4255-a100-51035bb88e47': { kind: 'ohne Bezug', note: 'Zeitraum gegen Betrag' },
  'e2d8d44f-a82c-4d24-b475-c9734e552e98': { kind: 'ohne Bezug', note: 'gleicher Wert' },
  '759bb766-1aee-4559-b8c8-b299aa44fa6f': { kind: 'löst ab', note: '62 löst 54 Euro ab' },
  '95b756ed-388c-44fe-9d3d-97981d44f5e6': { kind: 'löst ab', note: '62 löst 54 Euro ab' },
  '97fdd570-ebd5-45b8-9885-ac12680db9c1': { kind: 'ohne Bezug', note: 'Bedingung gegen Zeitraum' },
  '9771109c-8dfa-41a9-addd-1bd8d3a8f7d2': { kind: 'strittig', note: 'nur 042 gegen 042 und 047' },
}

interface Expectation {
  kind: ExpectedKind
  note: string
  /** Lesbarer Name. Ohne ihn steht der Anfang der Relations-ID. */
  name?: string
}

/**
 * Die acht Konfliktrelationen des Audits auf dem Stress Pack. Die Nummer im Namen ist `relation.seq`.
 * Geprüft am Originaltext vor dem ersten Lauf, siehe docs/checks/2026-12-16-second-check-diagnosis.md.
 */
export const STRESS: Record<string, Expectation> = {
  '72c1f459-029c-4568-ba7e-b6254f8b72c2': {
    name: 'stress-763',
    kind: 'ohne Bezug',
    note: 'Beschlussdatum zweier Beschlüsse',
  },
  '06cc56b3-fa9f-4f9a-912f-769ddc77e39e': {
    name: 'stress-781',
    kind: 'löst ab',
    note: 'LG-63: 5 löst 2 Werktage ab',
  },
  '055d9b28-061d-4fb7-9f89-b89e60ba5326': {
    name: 'stress-792',
    kind: 'ohne Bezug',
    note: 'Wert gegen Fristbeginn',
  },
  'bcd3c4f5-6457-455f-a399-e8c257f1a85f': {
    name: 'stress-812',
    kind: 'ohne Bezug',
    note: 'Wert gegen Bestandteil der Kennzahl',
  },
  '3dfbf581-ed22-4950-993a-3fea02e1556c': {
    name: 'stress-843',
    kind: 'ohne Bezug',
    note: 'Wert gegen Bezeichnung der Kennzahl',
  },
  '39b6fefd-d84f-49a7-a453-95a61a97cb9a': {
    name: 'stress-1041',
    kind: 'strittig',
    note: 'OPS-42 gegen Klasse P2, P1 steht nur im Register',
  },
  'd22cb9e3-3b06-4c09-b5f2-d52452babea9': {
    name: 'stress-1453',
    kind: 'löst ab',
    note: 'BC-17: 45 löst 15 Minuten ab',
  },
  '2f586565-2847-42e2-8025-f2d4f784cd4e': {
    name: 'stress-1633',
    kind: 'ohne Bezug',
    note: 'Beschlussdatum zweier Beschlüsse',
  },
}

/** So lange nacheinander hochgeladene Dokumente gelten als eine Lieferung. */
const BATCH_MS = 60_000

/**
 * Stellt die Eingabe von damals nach: nur die bis dahin hochgeladenen Dokumente, und bei einem früheren
 * Konflikt nur Stellen aus dem Dokument, das ihn neu prüfen ließ. `supported` steht wieder auf
 * `ungeprüft`, damit jedes Modell selbst urteilt. Öffnet die Datenbank nur lesend.
 */
export const run3Pairs = (path: string, expectations = RUN3): Pairs =>
  storedPairs(path, 'lauf3', expectations)

export function storedPairs(
  path: string,
  origin: CheckCase['origin'],
  expectations: Readonly<Record<string, Expectation>>,
): Pairs {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const store = new ClaimStore(db)
    const rows = db
      .prepare(
        `SELECT r.id, r.kind, r.a_id, r.b_id, a.run_id AS a_run, b.run_id AS b_run,
                k.document_text_id AS trigger, s.notebook_id AS notebook, v.created_at AS uploaded
         FROM relation r
         JOIN claim a ON a.id = r.a_id JOIN claim b ON b.id = r.b_id
         JOIN knowledge_run k ON k.id = r.run_id
         JOIN document_text d ON d.id = k.document_text_id
         JOIN source_version v ON v.id = d.version_id JOIN source s ON s.id = v.source_id
         WHERE r.kind IN ('widerspricht', 'löst ab', 'unklar') ORDER BY r.seq`,
      )
      .all() as Record<
      'id' | 'kind' | 'a_id' | 'b_id' | 'a_run' | 'b_run' | 'trigger' | 'notebook' | 'uploaded',
      string
    >[]
    const uploads = new Map(
      db
        .prepare(
          `SELECT d.id, v.created_at AS at FROM document_text d
           JOIN source_version v ON v.id = d.version_id`,
        )
        .all()
        .map((row) => [row.id as string, Date.parse(row.at as string)]),
    )
    const similarity = storedSimilarity(db)
    const result: Pairs = { pairs: [], unmatched: [] }
    for (const row of rows) {
      const expected = expectations[row.id]
      if (!expected) {
        result.unmatched.push({ id: row.id, reason: `${row.kind}, aber ohne Erwartung` })
        continue
      }
      const claimOf = (runId: string, id: string): RelateClaim => {
        const claim = store.claimsOfRun(runId).find((c) => c.id === id)
        if (!claim) throw new Error(`Aussage ${id} fehlt`)
        return { ...claim, supported: 'ungeprüft' }
      }
      const claims: CheckCase['claims'] = [
        claimOf(row.a_run, row.a_id),
        claimOf(row.b_run, row.b_id),
      ]
      const until = Date.parse(row.uploaded) + BATCH_MS
      const documents: RelateDocuments = new Map(
        store
          .documents(row.notebook)
          .filter(({ documentTextId: id }) => (uploads.get(id) ?? Infinity) <= until)
          .map(({ documentTextId, title, text }) => [
            documentTextId,
            { title, date: null, text, passages: store.passages(documentTextId) },
          ]),
      )
      const isRecheck = claims.every((c) => c.documentTextId !== row.trigger)
      result.pairs.push({
        id: expected.name ?? `${origin}-${row.id.slice(0, 8)}`,
        origin,
        expected: { kind: expected.kind, winner: expected.kind === 'löst ab' ? row.a_id : null },
        note: `${expected.note}, damals „${row.kind}“`,
        claims,
        documents,
        refs: selectPlaces(claims, documents, similarity).filter(
          (ref) => !isRecheck || ref.documentTextId === row.trigger,
        ),
        proof: null,
      })
    }
    const present = new Set(rows.map((row) => row.id))
    for (const [id, { note }] of Object.entries(expectations)) {
      if (!present.has(id)) result.unmatched.push({ id, reason: `Relation fehlt: ${note}` })
    }
    return result
  } finally {
    db.close()
  }
}

export function storedSimilarity(db: DatabaseSync): Similarity {
  const vectors = new Map(
    db
      .prepare(
        'SELECT document_text_id AS id, start, embedding FROM passage WHERE embedding IS NOT NULL',
      )
      .all()
      .map((row) => [
        `${row.start}:${row.id}`,
        // Kopie: Der Puffer aus SQLite ist nicht sicher auf 4 Byte ausgerichtet.
        new Float32Array(new Uint8Array(row.embedding as Uint8Array).buffer),
      ]),
  )
  return (a, b) => {
    const x = vectors.get(`${a.passageStart}:${a.documentTextId}`)
    const y = vectors.get(`${b.passageStart}:${b.documentTextId}`)
    return x && y ? cosine(x, y) : null
  }
}
