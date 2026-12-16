/**
 * Retrieval Audit ohne Antworten: Welche Belege findet B, welche ergänzt C, welche Hinweise gibt D?
 * Der Verlauf mit Uhrzeit steht auch in `results/audit-….wissen.log`, ohne den Puffer einer Pipe.
 *
 * node experiments/variants/audit.ts <challenge|stress>            nur B, braucht nur Ollama
 * node experiments/variants/audit.ts <challenge|stress> --wissen   auch C und D, erschließt auf LisaPC
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { TOP_K } from '../../src/answer/answers.ts'
import { KNOWLEDGE_VERSION } from '../../src/claims/queue.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { openAiStructuredModel } from '../../src/model/structured.ts'
import { main } from './cli.ts'
import { type Corpus, prepareCorpus } from './corpus.ts'
import { allCases, inputHash } from './format.ts'
import { lisaPc, requireReachable } from './lisapc.ts'
import { loadPack, PACKS, type Pack, type PackCase, type PackName, type Target } from './pack.ts'
import { type Found, VARIANTS } from './variants.ts'

type Range = { document: string; start: number; end: number }

/** Steht die Stelle ganz in den Passagen, auch auf mehrere verteilt? Leerraum zählt nicht. */
export function isCovered(target: Range, passages: readonly Range[], text: string): boolean {
  const own = passages.filter((p) => p.document === target.document)
  for (let i = target.start; i < target.end; i++) {
    if (/\s/.test(text[i] ?? '')) continue
    if (!own.some((p) => p.start <= i && i < p.end)) return false
  }
  return true
}

const strip = ({ passages, added, notes }: Found) => ({
  passages: passages.map(({ document, start, end }) => ({ document, start, end })),
  added: added ?? 0,
  notes: notes ?? [],
  chars: passages.reduce((sum, p) => sum + p.text.length, 0),
})

async function auditCase(pack: Pack, corpus: Corpus, gold: PackCase, withKnowledge: boolean) {
  const c = allCases(pack.split).find((x) => x.id === gold.id)
  if (!c) throw new Error(`${gold.id} fehlt`)
  const find = async (variant: string) => {
    const run = VARIANTS.get(variant)
    if (!run) throw new Error(`Variante ${variant} fehlt`)
    const started = performance.now()
    const found = await corpus.forCase(c, () => run(c, corpus))
    if (found.searchStatus !== 'ok') throw new Error(`${c.id}: Suche ${found.searchStatus}`)
    return { ...strip(found), ms: Math.round(performance.now() - started) }
  }
  const b = await find('B')
  const [cc, d] = withKnowledge ? [await find('C'), await find('D')] : [null, null]
  if (cc && d && JSON.stringify(cc.passages) !== JSON.stringify(d.passages)) {
    throw new Error(`${c.id}: C und D sehen verschiedene Passagen`)
  }
  const missing = (targets: Target[], passages: Range[]) =>
    targets
      .filter((t) => !isCovered(t, passages, pack.split.documents.get(t.document) ?? ''))
      .map((t) => t.name)
  const count = (targets: Target[]) => ({
    of: targets.length,
    missingB: missing(targets, b.passages),
    missingC: cc && missing(targets, cc.passages),
  })
  return {
    id: gold.id,
    family: gold.family,
    category: gold.category,
    activeDocuments: pack.split.documents.size - c.deselected.length,
    evidence: count(gold.evidence),
    counter: count(gold.counter),
    endpoints: count(gold.endpoints),
    resolution: count(gold.resolution),
    unreadable: gold.unreadable,
    b,
    c: cc,
    d,
  }
}
type Row = Awaited<ReturnType<typeof auditCase>>

/** Absolute Zahlen. Ein Nenner von 0 ist nicht definiert und heißt N/A. */
const ratio = (n: number, of: number) => (of === 0 ? 'N/A (0)' : `${n}/${of}`)

export function summary(rows: Row[], withKnowledge: boolean): string {
  const kinds = ['evidence', 'counter', 'endpoints', 'resolution'] as const
  const lines = kinds.map((kind) => {
    const of = rows.reduce((n, r) => n + r[kind].of, 0)
    const lostB = rows.reduce((n, r) => n + r[kind].missingB.length, 0)
    const lostC = rows.reduce((n, r) => n + (r[kind].missingC?.length ?? 0), 0)
    const won = rows.reduce(
      (n, r) =>
        n + r[kind].missingB.filter((name) => !(r[kind].missingC ?? []).includes(name)).length,
      0,
    )
    const c = withKnowledge ? ` | ${ratio(of - lostC, of)} | ${ratio(won, lostB)}` : ''
    return `| ${kind} | ${ratio(of - lostB, of)}${c} |`
  })
  const gaps = rows
    .filter((r) => r.evidence.missingB.length > 0 || r.unreadable.length > 0)
    .map((r) => {
      const c = r.evidence.missingC ? `; C: ${r.evidence.missingC.join(', ') || 'alles da'}` : ''
      const broken = r.unreadable.length > 0 ? `; nicht im Text: ${r.unreadable.join(' / ')}` : ''
      return `- ${r.id} (${r.category}), ohne Beleg in B: ${r.evidence.missingB.join(', ') || 'keiner'}${c}${broken}`
    })
  const acted = rows.filter((r) => (r.c?.added ?? 0) > 0)
  const noted = rows.filter((r) => (r.d?.notes.length ?? 0) > 0)
  const useful = acted.filter(
    (r) => r.evidence.missingB.length > (r.evidence.missingC ?? []).length,
  )
  const knowledge = withKnowledge
    ? `
- Intervention Coverage: ${ratio(acted.length, rows.length)}
- Useful Intervention Coverage: ${ratio(useful.length, rows.length)}
- Fälle mit Hinweisen in D: ${ratio(noted.length, rows.length)}
- Zeichen im Kontext, B → C: ${rows.reduce((n, r) => n + r.b.chars, 0)} → ${rows.reduce((n, r) => n + (r.c?.chars ?? 0), 0)}
`
    : ''
  return `| Belege | in B |${withKnowledge ? ' in C | von C wiedergefunden |' : ''}
|---|---|${withKnowledge ? '---|---|' : ''}
${lines.join('\n')}
${knowledge}
${gaps.join('\n') || '- B findet alle Belege.'}`
}

if (import.meta.main) {
  await main(async (signal) => {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { wissen: { type: 'boolean', default: false } },
    })
    const name = positionals[0] as PackName
    if (!(name in PACKS)) throw new Error(`Paket: ${Object.keys(PACKS).join(' oder ')}`)
    const pack = await loadPack(name)
    const embedder = ollamaEmbedder()
    const dir = join(import.meta.dirname, 'results')
    mkdirSync(dir, { recursive: true })
    const access = values.wissen ? lisaPc() : null
    if (access) await requireReachable(access, signal)
    // Jetzt lesen: Am Ende eines langen Laufs kann der Code im Ordner schon ein anderer sein.
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    const code = {
      gitSha: git('rev-parse', 'HEAD'),
      changed: git('status', '--porcelain', '--untracked-files=no') !== '',
      startedAt: new Date().toISOString(),
    }
    // Andere Prompts oder Dokumente ergeben einen anderen Ordner, nie einen gemischten Stand.
    const knowledgeDir = join(
      dir,
      `audit-${name}-${KNOWLEDGE_VERSION.slice(0, 8)}-${inputHash(pack.split).slice(0, 8)}.wissen`,
    )
    const log = (message: string) => {
      const line = `${new Date().toLocaleTimeString('de-AT')} ${message}`
      console.log(line)
      appendFileSync(`${knowledgeDir}.log`, `${line}\n`)
    }
    const corpus = await prepareCorpus(
      pack.split,
      embedder,
      access
        ? {
            model: openAiStructuredModel(access),
            dir: knowledgeDir,
            signal,
            log,
          }
        : undefined,
      pack.originals,
    )
    try {
      const rows: Row[] = []
      for (const gold of pack.cases) {
        rows.push(await auditCase(pack, corpus, gold, values.wissen))
      }
      const path = join(dir, `audit-${name}-${values.wissen ? 'BCD' : 'B'}.json`)
      const meta = {
        pack: name,
        topK: TOP_K,
        embedder: embedder.model,
        model: access?.model ?? null,
        knowledgeVersion: values.wissen ? KNOWLEDGE_VERSION : null,
        inputHash: inputHash(pack.split),
        ...code,
        at: new Date().toISOString(),
        passages: corpus.snapshot().passages.length,
      }
      writeFileSync(path, `${JSON.stringify({ meta, rows }, null, 1)}\n`)
      console.log(`${meta.passages} Passagen in ${pack.split.documents.size} Dokumenten\n`)
      console.log(summary(rows, values.wissen))
      console.log(`\n${path}`)
    } finally {
      corpus.close()
    }
  })
}
