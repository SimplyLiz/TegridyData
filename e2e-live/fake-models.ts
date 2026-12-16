/**
 * Sprachmodell und Ollama zum Trockenlauf von novara.ts: prüft den Ablauf, nicht die Güte.
 * Versteht nur „NN Euro netto“ und liefert sonst leere, gültige Ausgaben. FAKE_FAIL_ONCE=1 lässt
 * die erste Anfrage zum Erschließen scheitern. Aufruf: PORT=… node e2e-live/fake-models.ts
 */
import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'

interface ChatRequest {
  messages: { role: string; content: string }[]
  stream?: boolean
  response_format?: { json_schema: { schema: { properties: Record<string, unknown> } } }
}

const DIMENSION = 256
let failing = process.env.FAKE_FAIL_ONCE === '1'

/** Wörter auf feste Stellen verteilt: Ähnliche Texte liegen so nah beieinander. */
function embed(text: string): number[] {
  const vector = new Array<number>(DIMENSION).fill(0.001)
  for (const word of text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []) {
    let at = 7
    for (const char of word) at = (at * 31 + char.charCodeAt(0)) % DIMENSION
    vector[at] = (vector[at] ?? 0) + 1
  }
  return vector
}

function claims(user: string) {
  const passage = user.slice(user.indexOf('### Passage'))
  const quotes = [...new Set(passage.match(/\d+\s+Euro\s+netto/g) ?? [])]
  return quotes
    .filter((quote) => passage.split(quote).length === 2)
    .map((quote) => ({
      quote,
      subject: 'Enterprise-Tarif',
      attribute: 'Standardpreis',
      value: quote.split(/\s/)[0],
      unit: 'Euro',
      basis: null,
      negated: false,
      modality: 'gilt',
      scope: null,
      period: user.includes('2027') ? '2027' : '2026',
    }))
}

/** Nur die beiden Beschlüsse widersprechen sich: 54 gegen 62 Euro. */
function classify(user: string) {
  const value = (line: string) => /"Wert":"(\d+)"/.exec(line)?.[1]
  const own = value(user) ?? ''
  const all = [...user.matchAll(/^Kandidat (\d+): (.*)$/gm)].map(([, number, line = '']) => {
    const pair = [own, value(line)].sort().join()
    const kind = pair === '54,62' ? 'widerspricht' : 'ohne Bezug'
    return { candidate: Number(number), evidence: [], kind, question: null }
  })
  const isRelated = ({ kind }: { kind: string }) => kind !== 'ohne Bezug'
  return {
    unrelated: all.filter((r) => !isRelated(r)).map((r) => r.candidate),
    results: all.filter(isRelated),
  }
}

function check(user: string) {
  const places = user.split(/(?=Stelle \d+)/)
  const clause = /Beschluss BR-2026-042 ersetzt\s+Beschluss BR-2026-041\s+vollständig/
  const hit = places.find((place) => /^Stelle \d+\b/.test(place) && clause.test(place))
  const labels = /^### Kennungen .*\n(.+)\n(.+)$/m.exec(user)
  const first62 = /Aussage 1: .*"Wert":"62"/.test(user)
  return {
    supported1: true,
    supported2: true,
    sameAttribute: true,
    evidence: hit
      ? [{ place: Number(/\d+/.exec(hit)?.[0]), quote: clause.exec(hit)?.[0] ?? '' }]
      : [],
    verdict: hit ? 'löst ab' : 'widerspricht',
    current: hit ? (labels?.[first62 ? 1 : 2] ?? null) : null,
    extent: 'ganz',
    question: hit ? null : 'Welcher Beschluss gilt?',
  }
}

function structured(field: string | undefined, user: string): object {
  if (field === 'claims') return { claims: claims(user) }
  if (field === 'conditions') return { conditions: [] }
  if (field === 'supported1') return check(user)
  if (user.includes('Kandidat 1:')) return classify(user)
  const numbers = [...user.matchAll(/^(\d+)\. Gegenstand/gm)].map((match) => Number(match[1]))
  return { results: numbers.map((nr) => ({ nr, quote: null, result: 'unklar' })) }
}

/** Die erste Zeile mit einem Betrag, sonst die erste lange Zeile, wörtlich und mit Beleg. */
function answer(user: string): string {
  if (/Japan/.test(user.slice(-200))) return 'Dazu steht nichts in den Passagen.'
  const lines = [...user.matchAll(/### Passage (\d+) .*\n([\s\S]*?)\n### Ende/g)].flatMap(
    ([, nr, text = '']) => text.split('\n').map((line) => ({ nr, line: line.trim() })),
  )
  const found = lines.find(({ line }) => /\d+ Euro netto/.test(line))
  const { nr, line } = found ?? lines.find(({ line }) => line.length > 40) ?? { nr: '1', line: '' }
  return `In den Passagen steht: ${line}<zitat nr="${nr}">${line}</zitat>`
}

const server = createServer(async (request, response) => {
  const reply = (body: object, status = 200) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (request.url === '/api/embed') {
    const { input } = (await json(request)) as { input: string[] }
    return reply({ embeddings: input.map(embed) })
  }
  if (request.url !== '/v1/chat/completions') return reply({ error: 'unbekannt' }, 404)
  const { messages, stream, response_format } = (await json(request)) as ChatRequest
  const user = messages.findLast(({ role }) => role === 'user')?.content ?? ''
  if (stream) {
    const chunk = { choices: [{ delta: { content: answer(user) }, finish_reason: 'stop' }] }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    return response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`)
  }
  if (response_format && failing) {
    failing = false
    return reply({ error: 'absichtlich' }, 500)
  }
  const [field] = Object.keys(response_format?.json_schema.schema.properties ?? {})
  const content = response_format
    ? JSON.stringify(structured(field, user))
    : (user.split('Letzte Frage: ').at(-1) ?? user)
  reply({ choices: [{ message: { content }, finish_reason: 'stop' }] })
})
const port = Number(process.env.PORT || 4199)
server.listen(port, '127.0.0.1', () => console.log(`Attrappen auf http://127.0.0.1:${port}`))
