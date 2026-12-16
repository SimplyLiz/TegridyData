/**
 * Messung der Varianten: die ganze Kette je Fall, von der Aussage bis zum Zitat. Ohne Netz und
 * Schlüssel, der Wissensstand wird nur als Kopie geöffnet.
 *
 * node experiments/variants/kette.ts <Antwortdatei>   schreibt <Antwortdatei ohne .jsonl>.kette.md
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Split } from '../../evals/load.ts'
import type { EvalCase } from '../../evals/schema.ts'
import type { Conflict } from '../../src/claims/conflicts.ts'
import { type KnowledgeState, knowledgeState } from '../../src/claims/knowledge-state.ts'
import type { StoredClaim, StoredRelation } from '../../src/store/claims.ts'
import { Store } from '../../src/store/store.ts'
import { main, openSplit } from './cli.ts'
import { type AnswerRow, allCases, checkInput, readAnswers } from './format.ts'

interface Place {
  document: string
  start: number
  end: number
}
const overlaps = (a: Place, b: Place) =>
  a.document === b.document && a.start < b.end && b.start < a.end
const line = (text: string) => text.replace(/\s+/g, ' ').trim()
const list = (items: string[]) => (items.length > 0 ? items.join('\n') : '- keine')

/** Anteil der Fälle, in denen C und D etwas anderes schicken als B. Nur Lauf 1, die Anfrage ist je Lauf gleich. */
export function intervention(rows: AnswerRow[]) {
  const first = rows.filter((r) => r.run === 1)
  const of = (variant: string) =>
    new Map(first.filter((r) => r.variant === variant).map((r) => [r.caseId, r]))
  const [b, c, d] = [of('B'), of('C'), of('D')]
  const differs = (x: Map<string, AnswerRow>, y: Map<string, AnswerRow>) => {
    const both = [...x].filter(([id]) => y.has(id))
    return {
      cases: both
        .filter(([id, r]) => {
          const other = y.get(id)?.requestHash
          if (!r.requestHash || !other) throw new Error(`${id}: Hash der Anfrage fehlt`)
          return r.requestHash !== other
        })
        .map(([id]) => id),
      of: both.length,
    }
  }
  return { cFromB: differs(c, b), dFromB: differs(d, b), dFromC: differs(d, c) }
}

export function chain(split: Split, dir: string, rows: AnswerRow[]): string {
  const stand = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as {
    notebookId: string
    versions: [string, string][]
  }
  const store = new Store(join(dir, 'ancs.db'))
  try {
    const versions = new Map(stand.versions)
    const paths = new Map(
      stand.versions.map(([path, id]) => [store.textOfVersion(id)?.id ?? '', path]),
    )
    const placeOf = (e: { documentTextId: string; start: number; end: number }): Place => ({
      document: paths.get(e.documentTextId) ?? '?',
      start: e.start,
      end: e.end,
    })
    const relations = store.claims.relationsOfNotebook(stand.notebookId)
    const select = (c: EvalCase, selected: boolean) => {
      for (const path of c.deselected) {
        const version = store.version(versions.get(path) ?? '')
        if (!version) throw new Error(`${path}: abgewähltes Dokument fehlt`)
        store.setSelected(version, selected)
      }
    }

    const claimText = (c: StoredClaim) =>
      `${c.subject} | ${c.attribute} | ${c.value}${c.unit ? ` ${c.unit}` : ''}` +
      `${c.negated ? ' | verneint' : ''}${c.scope ? ` | gilt für: ${c.scope}` : ''}` +
      `${c.period ? ` | Zeitraum: ${c.period}` : ''} | gestützt: ${c.supported}`
    const conflictText = (knowledge: KnowledgeState, conflict: Conflict) => {
      const side = (id: string) => {
        const claim = knowledge.claims.get(id)
        if (!claim) throw new Error(`Aussage ${id} fehlt`)
        const { place, state } = knowledge.claimView(id)
        const mark = id === conflict.preferredId ? ', hat Vorrang' : ''
        return `  - ${placeOf(claim).document}: „${line(place.quoted)}“ (${state}${mark})`
      }
      const proofs = knowledge.evidenceOf(conflict).map((e) => {
        const { document, start, end } = placeOf(e)
        return `  - Beleg ${document}: „${line(split.documents.get(document)?.slice(start, end) ?? '')}“`
      })
      return [`- **${conflict.status}**`, ...conflict.claimIds.map(side), ...proofs].join('\n')
    }

    const caseText = (c: EvalCase): string => {
      select(c, false)
      const knowledge = knowledgeState(store, stand.notebookId)
      select(c, true)
      const claims = [...knowledge.claims.values()]
      const spots = new Map(
        c.evidence.map((e) => {
          const start = split.documents.get(e.document)?.indexOf(e.quote) ?? -1
          if (start < 0) throw new Error(`${c.id}: Belegstelle ${e.id} fehlt`)
          return [e.id, { document: e.document, start, end: start + e.quote.length }]
        }),
      )
      const at = (id: string) => {
        const spot = spots.get(id)
        return spot ? claims.filter((claim) => overlaps(placeOf(claim), spot)) : []
      }
      const compared = (from: string, to: string): string => {
        const [a, b] = [at(from), at(to)].map((x) => new Set(x.map((claim) => claim.id)))
        if (!a?.size || !b?.size) return 'Aussage fehlt, kein Paar möglich'
        const found = relations.filter(
          (r) => (a.has(r.a) && b.has(r.b)) || (a.has(r.b) && b.has(r.a)),
        )
        if (found.length === 0) return 'nie als Kandidat verglichen'
        const direction = (r: StoredRelation) =>
          r.kind === 'löst ab' ? ` (${a.has(r.a) ? `${from} → ${to}` : `${to} → ${from}`})` : ''
        return found.map((r) => `${r.kind}${direction(r)}`).join(', ')
      }
      const evidenceText = c.evidence.map((e) => {
        const here = at(e.id)
        const proof = here.map((claim) => {
          const { place, state } = knowledge.claimView(claim.id)
          return `  - ${claimText(claim)} | ${state}\n    „${line(place.quoted)}“`
        })
        return [
          `- \`${e.id}\` ${e.document}: „${line(e.quote)}“`,
          ...(proof.length > 0 ? proof : ['  - **keine Aussage**']),
        ].join('\n')
      })
      const touching = knowledge.conflicts.filter((conflict) =>
        conflict.claimIds.some((id) => {
          const claim = knowledge.claims.get(id)
          return claim && [...spots.values()].some((spot) => overlaps(placeOf(claim), spot))
        }),
      )
      const answers = rows
        .filter((r) => r.caseId === c.id)
        .sort((x, y) => x.run - y.run || (x.variant < y.variant ? -1 : 1))
        .map((r) => {
          const missing = c.evidence
            .filter((e) => !r.passages.some((p) => overlaps(p, spots.get(e.id) as Place)))
            .map((e) => e.id)
          const own = r.passages.length - (r.added ?? 0)
          const added = r.passages
            .slice(own)
            .map((p) => `  - ergänzt: ${p.document} [${p.start}, ${p.end})`)
          const notes = (r.notes ?? []).map(
            (n) =>
              `  - Hinweis ${n.status}${n.hasPriority ? ', erste Seite hat Vorrang' : ''}: ` +
              n.sides.map((s) => `„${line(s.quoted)}“ (${s.state})`).join(' / '),
          )
          const body = r.segments.map(
            (s) =>
              `  > ${line(s.text)}${s.citations.map((q) => ` [${q.valid ? '' : 'UNGÜLTIG '}${q.document ?? '?'}: „${line(q.quoted)}“]`).join('')}`,
          )
          return [
            `- **${r.variant}, Lauf ${r.run}**: ${own} Passagen gefunden, ${r.added ?? 0} ergänzt, ` +
              `${r.notes?.length ?? 0} Hinweise, ${r.inputTokens ?? '?'} Tokens ein, ` +
              `${(r.totalMs / 1000).toFixed(1)} s, Anfrage ${r.requestHash?.slice(0, 8) ?? '?'}` +
              `${missing.length > 0 ? `, **im Kontext fehlt: ${missing.join(', ')}**` : ''}`,
            ...added,
            ...notes,
            ...(r.error === null ? body : [`  - **gescheitert: ${r.error}**`]),
          ].join('\n')
        })
      return `## ${c.id} (${c.category})

Frage: ${c.question}
Erwartet: ${c.expected.status}. ${c.expected.answer}

Belegstellen und Aussagen:
${list(evidenceText)}

Relationen, erwartet und gespeichert:
${list(c.relations.map((r) => `- ${r.from} ${r.type} ${r.to}: ${compared(r.from, r.to)}`))}

Konflikte an den Belegstellen:
${list(touching.map((conflict) => conflictText(knowledge, conflict)))}

Antworten:
${list(answers)}
`
    }

    const ids = new Set(rows.map((r) => r.caseId))
    const cases = allCases(split).filter((c) => ids.has(c.id))
    const all = knowledgeState(store, stand.notebookId)
    const { cFromB, dFromB, dFromC } = intervention(rows)
    const share = ({ cases: found, of }: { cases: string[]; of: number }) =>
      `${found.length} von ${of}${found.length > 0 ? `: ${found.join(', ')}` : ''}`
    return `# Kette je Fall

Andere Anfrage als B: C in ${share(cFromB)}. D in ${share(dFromB)}.
Andere Anfrage als C: D in ${share(dFromC)}.

${all.claims.size} Aussagen, ${relations.length} verglichene Paare, ${all.conflicts.length} Konflikte.

${cases.map(caseText).join('\n')}
## Alle Konflikte, alle Dokumente ausgewählt

${list(all.conflicts.map((conflict) => conflictText(all, conflict)))}
`
  } finally {
    store.close()
  }
}

if (import.meta.main) {
  await main(() => {
    const [path] = process.argv.slice(2)
    if (!path?.endsWith('.jsonl')) throw new Error('Aufruf: … <Antwortdatei>')
    const log = readAnswers(path)
    const split = openSplit(log.meta.split)
    checkInput(log.meta, split)
    const base = path.replace(/\.jsonl$/, '')
    const copy = mkdtempSync(join(tmpdir(), 'ancs-kette-'))
    try {
      cpSync(`${base}.wissen`, copy, { recursive: true })
      writeFileSync(`${base}.kette.md`, chain(split, copy, log.rows))
    } finally {
      rmSync(copy, { recursive: true, force: true })
    }
    console.log(`${base}.kette.md`)
  })
}
