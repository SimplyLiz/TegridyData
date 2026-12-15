/**
 * Wie wörtlich zitiert das Entwicklungsmodell? Nur Entwicklungsfälle, Passagen aus der Vektorsuche.
 *
 * keymaster exec LISAPC_API_KEY --reason "…" -- pnpm versuch:zitate [Anzahl Fälle]
 * NODE_EXTRA_CA_CERTS zeigt auf das Zertifikat der Heimnetz-CA.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { loadSplit } from '../../evals/load.ts'
import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
import { ollamaEmbedder } from '../../src/embeddings/ollama.ts'
import { indexPassages, vectorOrder } from '../embeddings/experiment.ts'

const TOP_K = 10
const apiKey = process.env.LISAPC_API_KEY
if (!apiKey) throw new Error('LISAPC_API_KEY fehlt')

const split = loadSplit('dev')
if (split.errors.length > 0) throw new Error(split.errors.join('\n'))
const all = indexPassages(split, 'titel+pfad+text')
const titles = new Map(split.families.flatMap((f) => f.documents).map((d) => [d.path, d.title]))
const { order } = await vectorOrder(split, ollamaEmbedder(), all)
const matches = new Map<string, number>()
const model = openAiCompatibleModel({
  baseUrl: process.env.LISAPC_URL || 'https://lisa-linux.local:8080/v1',
  apiKey,
  model: process.env.LISAPC_MODEL || 'qwen4-35b-a3b',
  onQuotes: (found) => {
    for (const m of found) matches.set(m, (matches.get(m) ?? 0) + 1)
  },
})

const cases = split.families.flatMap((f) => f.cases)
const limit = Number(process.argv[2] ?? cases.length)
// Gleichmäßig über alle Familien statt nur die ersten.
const step = cases.length / Math.min(limit, cases.length)
const chosen = cases.map((c, i) => ({ c, i })).filter(({ i }) => Math.floor(i % step) === 0)

interface Row {
  id: string
  category: string
  expected: string
  facts: boolean[]
  forbidden: string[]
  stop: string
  firstText: number
  ms: number
  citations: { document: string; start: number; quoted: string; found: string }[]
  evidence: { id: string; retrieved: boolean; cited: boolean }[]
  question: string
  target: string
  text: string
}

const rows: Row[] = []
for (const { c, i } of chosen) {
  const active = all.flatMap((p, n) => (c.deselected.includes(p.document) ? [] : [n]))
  const hits = order(i, active)
    .slice(0, TOP_K)
    .flatMap((n) => all[n] ?? [])
  const started = Date.now()
  let firstText = 0
  let text = ''
  let stop = 'abgebrochen'
  const citations: Row['citations'] = []
  const request = {
    question: c.question,
    history: [],
    passages: hits.map((p) => ({
      title: titles.get(p.document) ?? p.document,
      headings: p.headings,
      text: p.text,
    })),
  }
  for await (const event of model.answer(request, AbortSignal.timeout(300_000))) {
    if (event.type === 'text') {
      firstText ||= Date.now() - started
      text += event.text
    } else if (event.type === 'citation') {
      const hit = hits[event.passage]
      citations.push({
        document: hit?.document ?? '?',
        start: (hit?.start ?? 0) + event.start,
        quoted: event.quoted,
        found: event.start >= 0 ? 'ja' : 'nein',
      })
    } else if (event.type === 'stop') stop = event.reason
  }
  const lower = text.toLowerCase()
  const evidence = c.evidence.map((e) => {
    const from = split.documents.get(e.document)?.indexOf(e.quote) ?? -1
    const to = from + e.quote.length
    return {
      id: e.id,
      retrieved: hits.some((h) => h.document === e.document && h.start < to && h.end > from),
      cited: citations.some(
        (q) =>
          q.found === 'ja' &&
          q.document === e.document &&
          q.start < to &&
          q.start + q.quoted.length > from,
      ),
    }
  })
  const row: Row = {
    id: c.id,
    category: c.category,
    expected: c.expected.status,
    facts: c.expected.facts.map((g) => g.some((f) => lower.includes(f.toLowerCase()))),
    forbidden: c.expected.forbidden.filter((f) => lower.includes(f.toLowerCase())),
    stop,
    firstText,
    ms: Date.now() - started,
    citations,
    evidence,
    question: c.question,
    target: c.expected.answer,
    text,
  }
  rows.push(row)
  const bad = citations.filter((q) => q.found === 'nein').length
  console.log(
    `${c.id}: ${citations.length} Zitate, ${bad} ungültig, Fakten ${row.facts.filter(Boolean).length}/${row.facts.length}, ` +
      `Belege ${evidence.filter((e) => e.cited).length}/${evidence.length}, ${(row.ms / 1000).toFixed(1)} s, ${stop}`,
  )
}

const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0)
const bad = (r: (typeof rows)[number]) => r.citations.filter((q) => q.found === 'nein').length
console.log(`
${rows.length} Fälle
Zitate ungültig: ${sum(bad)} von ${sum((r) => r.citations.length)}, betrifft ${rows.filter((r) => bad(r) > 0).length} Antworten
Gefunden: ${[...matches].map(([m, n]) => `${m} ${n}`).join(', ')}
Faktengruppen im Text: ${sum((r) => r.facts.filter(Boolean).length)} von ${sum((r) => r.facts.length)}
Belegstellen zitiert: ${sum((r) => r.evidence.filter((e) => e.cited).length)} von ${sum((r) => r.evidence.length)} (gefunden: ${sum((r) => r.evidence.filter((e) => e.retrieved).length)})
Antworten mit verbotener Zeichenkette: ${rows.filter((r) => r.forbidden.length > 0).length}
Sekunden: erste Zeichen Median ${(rows.map((r) => r.firstText).sort((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 0) / 1000}, gesamt ${(sum((r) => r.ms) / 1000).toFixed(0)}`)

const dir = new URL('./results/', import.meta.url)
await mkdir(dir, { recursive: true })
const file = new URL(`${new Date().toISOString().replaceAll(':', '-')}.json`, dir)
await writeFile(
  file,
  `${JSON.stringify({ model: model.name, topK: TOP_K, matches: Object.fromEntries(matches), rows }, null, 2)}\n`,
)
console.log(file.pathname)
