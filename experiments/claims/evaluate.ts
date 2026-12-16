import type { Split } from '../../evals/load.ts'
import type { TextRange } from '../../src/citations/verify.ts'
import { addTokens, NO_TOKENS } from '../../src/model/structured.ts'
import { allCases } from '../variants/format.ts'
import { type InputDocument, type Log, passageKey } from './format.ts'

/** Eine Stelle zählt einmal, auch wenn mehrere Fälle sie nennen. */
interface Spot extends TextRange {
  document: string
  quote: string
  /** `Fall/Beleg` */
  names: string[]
  inRelation: boolean
  coverage: 'abgedeckt' | 'berührt' | 'fehlt'
  /** false: Eine Passage dieser Stelle fehlt im Lauf oder ist gescheitert. */
  processed: boolean
}

export interface Evaluation {
  spots: Spot[]
  /** Verschiedene Paare, für die Schritt 6 beide Seiten braucht. */
  pairs: { total: number; covered: number }
}

function overlap(a: TextRange, b: TextRange): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start))
}

/**
 * Abgedeckt: Die Überlappung macht mindestens die halbe kürzere Stelle aus. So zählt ein knappes
 * Zitat im längeren Beleg und umgekehrt, ein zufällig angeschnittener Rand aber nicht.
 */
export function covers(claim: TextRange, spot: TextRange): boolean {
  const shorter = Math.min(claim.end - claim.start, spot.end - spot.start)
  return overlap(claim, spot) * 2 >= shorter
}

export function evaluate(split: Split, documents: InputDocument[], log: Log): Evaluation {
  const passages = new Map(documents.map((d) => [d.path, d.passages]))
  const rows = [...log.rows.values()].filter((r) => r.type === 'passage')
  const spots = new Map<string, Spot>()
  const pairs = new Map<string, boolean>()

  for (const c of allCases(split)) {
    const inRelation = new Set(c.relations.flatMap((r) => [r.from, r.to, r.proof]))
    const byId = new Map<string, Spot>()
    for (const { id, document, quote } of c.evidence) {
      const start = split.documents.get(document)?.indexOf(quote) ?? -1
      if (start === -1) throw new Error(`${c.id}/${id}: Zitat nicht im Dokument`)
      const range = { start, end: start + quote.length }
      const key = passageKey(document, range)
      let spot = spots.get(key)
      if (!spot) {
        const claims = rows.filter((r) => r.document === document).flatMap((r) => r.claims)
        spot = {
          document,
          quote,
          ...range,
          names: [],
          inRelation: false,
          coverage: claims.some((claim) => covers(claim, range))
            ? 'abgedeckt'
            : claims.some((claim) => overlap(claim, range) > 0)
              ? 'berührt'
              : 'fehlt',
          processed: (passages.get(document) ?? [])
            .filter((p) => overlap(p, range) > 0)
            .every((p) => log.rows.get(passageKey(document, p))?.error === null),
        }
        spots.set(key, spot)
      }
      spot.names.push(`${c.id}/${id}`)
      spot.inRelation ||= inRelation.has(id)
      byId.set(id, spot)
    }
    for (const { from, to } of c.relations) {
      const ends = [byId.get(from), byId.get(to)]
      const key = ends.map((s) => s && passageKey(s.document, s)).sort()
      pairs.set(
        key.join(' '),
        ends.every((s) => s?.coverage === 'abgedeckt'),
      )
    }
  }
  return {
    spots: [...spots.values()],
    pairs: { total: pairs.size, covered: [...pairs.values()].filter(Boolean).length },
  }
}

export function renderReport(
  documents: InputDocument[],
  log: Log,
  { spots, pairs }: Evaluation,
): string {
  const rows = [...log.rows.values()]
  const passageRows = rows.filter((r) => r.type === 'passage')
  const conditionRows = rows.filter((r) => r.type === 'bedingungen')
  const ok = <T extends { error: string | null }>(list: T[]) => list.filter((r) => r.error === null)
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  const reasons = (list: typeof rows) => {
    const all = list.flatMap((r) => r.discarded)
    const count = (reason: string) => all.filter((d) => d.reason === reason).length
    return `${all.length} (nicht gefunden ${count('nicht gefunden')}, mehrfach ${count('mehrfach')})`
  }
  const usage = log.attempts.map((r) => r.usage).reduce(addTokens, NO_TOKENS)
  const coverage = (name: string, list: Spot[]) => {
    const count = (c: Spot['coverage']) => list.filter((s) => s.coverage === c).length
    return `| ${name} | ${list.length} | ${count('abgedeckt')} | ${count('berührt')} | ${count('fehlt')} |`
  }
  const missing = spots.filter((s) => s.coverage !== 'abgedeckt')
  const failed = rows.filter((r) => r.error !== null)

  return [
    '## Lauf',
    `- Dokumente mit Bedingungssuche: ${ok(conditionRows).length} von ${documents.length}`,
    `- Passagen: ${ok(passageRows).length} von ${sum(documents.map((d) => d.passages.length))}`,
    `- Aussagen: ${sum(passageRows.map((r) => r.claims.length))}, verworfen: ${reasons(passageRows)}`,
    `- Bedingungen: ${sum(conditionRows.map((r) => r.conditions.length))}, verworfen: ${reasons(conditionRows)}`,
    `- Aufrufe: ${usage.calls}, Tokens: ${usage.inputTokens} ein, ${usage.outputTokens} aus`,
    `- Dauer: ${(sum(log.attempts.map((r) => r.ms)) / 1000).toFixed(1)} s`,
    ...failed.map(
      (r) =>
        `- Gescheitert: ${r.document}${r.type === 'passage' ? ` ${r.start}–${r.end}` : ', Bedingungen'}: ${r.error}`,
    ),
    '',
    '## Belegstellen',
    'Geprüft wird nur der Ort, nicht ob die Aussage inhaltlich stimmt. Jede Stelle zählt einmal.',
    '',
    '| Stellen | gesamt | abgedeckt | nur berührt | fehlt |',
    '|---|---|---|---|---|',
    coverage('alle aus `evidence`', spots),
    coverage(
      'davon in `relations`',
      spots.filter((s) => s.inRelation),
    ),
    '',
    `Paare aus \`relations\` mit beiden Seiten abgedeckt: ${pairs.covered} von ${pairs.total}`,
    '',
    '## Nicht abgedeckt',
    ...(missing.length === 0 ? ['keine'] : []),
    ...missing.map(
      (s) =>
        `- ${s.document} ${s.start}–${s.end}, ${s.coverage}${s.processed ? '' : ', Passage nicht erschlossen'}${s.inRelation ? ', in Relation' : ''} (${s.names.join(', ')}): ${JSON.stringify(s.quote)}`,
    ),
  ].join('\n')
}
