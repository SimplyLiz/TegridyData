import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  AnswerSegment,
  AnswerStreamEvent,
  AnswerView,
  CitationView,
  DocumentTextView,
  ImportStep,
  NotebookView,
  SourceView,
  VersionView,
} from '../../src/shared/api.ts'
import { createAdminMock } from './admin.ts'
import { extractPdf } from './extract.ts'

/**
 * API-Attrappe im Speicher, nur für Entwicklung und e2e. Passwort: `mock`.
 * Sonderfälle über Wörter in der Frage: !fehler !leer !teilweise !abbruch !sprachmodell !langsam !session.
 * Der Admin-Bereich steht in admin.ts.
 * Eine Datei mit „kaputt“ im Namen scheitert beim Lesen, beim Wiederholen klappt sie.
 */
const password = process.env.EV_MOCK_PASSWORD ?? 'mock'
const steps: ImportStep[] = ['registrieren', 'lesen', 'zerlegen', 'indexieren']
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface Stored {
  bytes: Uint8Array
  hash: string
  failOnce: boolean
}

export function createMock() {
  const notebook: NotebookView = {
    id: 'nb',
    name: 'Norvelt Kältetechnik',
    revision: 1,
    sources: [],
  }
  const files = new Map<string, Stored>()
  const texts = new Map<string, DocumentTextView>()
  const answers: AnswerView[] = []
  const sessions = new Set<string>()
  const admin = createAdminMock()

  const findVersion = (id: string) => {
    for (const source of notebook.sources) {
      const version = source.versions.find((v) => v.id === id)
      if (version) return { source, version }
    }
    return null
  }

  async function runImport(source: SourceView, version: VersionView) {
    const stored = files.get(version.id)
    if (!stored) return
    const state = version.import
    for (const step of steps.slice(steps.indexOf(state.step))) {
      Object.assign(state, { status: 'laeuft', step, done: 0, total: 1, error: null })
      await wait(250)
      if (step === 'lesen') {
        if (stored.failOnce) {
          stored.failOnce = false
          Object.assign(state, {
            status: 'fehler',
            error: 'Die Datei konnte nicht gelesen werden.',
            retryable: true,
          })
          return
        }
        const read =
          version.kind === 'pdf'
            ? await extractPdf(stored.bytes)
            : { text: new TextDecoder().decode(stored.bytes), boxes: [], pages: [] }
        const id = randomUUID()
        texts.set(id, {
          id,
          versionId: version.id,
          title: source.title,
          kind: version.kind,
          ...read,
        })
        version.documentTextId = id
        version.pagesWithoutText = read.pages
          .map((_, index) => index + 1)
          .filter((page) => !read.boxes.some((box) => box.page === page))
      }
      if (step === 'indexieren') {
        state.total = 12
        for (; state.done < state.total; state.done++) await wait(90)
      }
    }
    for (const other of source.versions) other.selected = other === version
    Object.assign(state, { status: 'durchsuchbar' })
    notebook.revision++
  }

  function search(question: string): AnswerSegment[] {
    const words = question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []
    const hits: { score: number; segment: AnswerSegment }[] = []
    for (const version of notebook.sources.flatMap((source) => source.versions)) {
      const document = version.selected && texts.get(version.documentTextId ?? '')
      if (!document) continue
      for (const match of document.text.matchAll(/[^\n](?:[^\n]|\n(?!\n))+/g)) {
        const quoted = match[0].trimEnd()
        const score = words.filter((word) => quoted.toLowerCase().includes(word)).length
        if (score === 0) continue
        const start = match.index
        const citation: CitationView = {
          id: randomUUID(),
          title: document.title,
          documentTextId: document.id,
          start,
          end: start + quoted.length,
          quoted,
          page: document.boxes.find((box) => box.end > start)?.page ?? null,
        }
        hits.push({
          score,
          segment: { text: quoted, citations: [citation], invalidCitation: false },
        })
      }
    }
    return hits
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((hit) => hit.segment)
  }

  /** Stellt eine formulierte Antwort mit belegten, unbelegten und ungültigen Teilen nach. */
  function formulated(found: AnswerSegment[]): AnswerSegment[] {
    return [
      { text: 'In den Unterlagen steht dazu Folgendes. ', citations: [], invalidCitation: false },
      ...found.map((hit) => ({
        ...hit,
        text: `${hit.text.split(/(?<=[.:])\s/)[0]?.replace(/\n/g, ' ')} `,
      })),
      {
        text: 'Für Bestandskunden gilt der Preis ab dem nächsten Quartal.',
        citations: [],
        invalidCitation: true,
      },
    ]
  }

  async function ask(question: string, response: ServerResponse) {
    const asked = (word: string) => question.includes(`!${word}`)
    const selected = notebook.sources
      .flatMap((source) => source.versions)
      .some((version) => version.selected && version.import.status === 'durchsuchbar')
    const answer: AnswerView = {
      id: randomUUID(),
      question,
      segments: [],
      searchStatus: 'ok',
      status: 'wird_erzeugt',
      error: null,
      model: asked('sprachmodell') ? 'claude-mock' : 'fundstellen',
      revision: notebook.revision,
      createdAt: new Date().toISOString(),
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
    response.flushHeaders()
    // Wie der echte Server: `start` kommt erst nach der Suche.
    await wait(asked('langsam') ? 3000 : 500)
    answers.push(answer)
    const emit = (event: AnswerStreamEvent) =>
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    emit({ type: 'start', answer })
    await wait(150)
    if (asked('fehler')) {
      answer.searchStatus = 'fehler'
      answer.status = 'unvollstaendig'
      answer.error = 'Das Embedding-Modell antwortet nicht.'
    } else if (asked('leer') || !selected) {
      answer.searchStatus = 'leer'
      answer.status = 'fertig'
    } else {
      if (asked('teilweise')) answer.searchStatus = 'teilweise'
      const found = search(question)
      const segments =
        found.length === 0
          ? [{ text: 'Keine passende Stelle gefunden.', citations: [], invalidCitation: false }]
          : asked('sprachmodell')
            ? formulated(found)
            : found
      for (const piece of segments
        .map((s) => s.text)
        .join('')
        .match(/[\s\S]{1,24}/gu) ?? []) {
        emit({ type: 'text', text: piece })
        await wait(asked('langsam') ? 200 : 15)
        if (asked('abbruch')) break
      }
      if (asked('abbruch')) {
        response.destroy()
        await wait(2500)
      } else {
        answer.status = 'wird_geprueft'
        emit({ type: 'status', status: answer.status })
        await wait(asked('langsam') ? 1500 : 200)
      }
      answer.segments = segments
      const invalid = segments.some((segment) => segment.invalidCitation)
      answer.status = invalid ? 'unvollstaendig' : 'fertig'
      answer.error = invalid ? 'Ein Zitat hat die Prüfung nicht bestanden.' : null
    }
    if (response.destroyed) return
    emit({ type: 'final', answer })
    response.end()
  }

  return async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://mock')
    const path = url.pathname.replace(/^\/api/, '')
    const route = `${request.method} ${path.replace(/^(\/(?:notebooks|versions|sources|texts))\/[^/]+/, '$1/:id')}`
    const id = path.split('/')[2] ?? ''
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      response.end(JSON.stringify(body))
    }
    const fail = (status: number, error: string) => reply(status, { error })
    const token = /ev_mock=([^;]+)/.exec(request.headers.cookie ?? '')?.[1] ?? ''
    const body = new Request('http://mock', {
      method: 'POST',
      headers: { 'Content-Type': request.headers['content-type'] ?? 'text/plain' },
      body: await readBody(request),
    })

    if (route === 'GET /session') return reply(200, { loggedIn: sessions.has(token) })
    if (route === 'POST /login') {
      const input = (await body.json()) as { password?: string }
      if (input.password !== password) return fail(401, 'Das Passwort stimmt nicht.')
      const next = randomUUID()
      sessions.add(next)
      const cookie = `ev_mock=${next}; Path=/; HttpOnly; SameSite=Strict`
      return reply(200, { loggedIn: true }, { 'Set-Cookie': cookie })
    }
    const { origin, host } = request.headers
    if (request.method !== 'GET' && (!origin || new URL(origin).host !== host))
      return fail(403, 'Anfrage von fremder Herkunft abgelehnt.')
    if (!sessions.has(token)) return fail(401, 'Nicht angemeldet.')
    if (path.startsWith('/admin/')) {
      const result = await admin(request.method ?? 'GET', url, token, () => body.json())
      return reply(result.status, result.body)
    }

    switch (route) {
      case 'POST /logout':
        sessions.delete(token)
        return reply(200, { loggedIn: false })
      case 'GET /notebooks':
        return reply(200, [notebook])
      case 'GET /notebooks/:id':
        return reply(200, notebook)
      case 'GET /notebooks/:id/answers':
        return reply(200, answers)
      case 'POST /notebooks/:id/questions': {
        const { question } = (await body.json()) as { question: string }
        if (question.includes('!session')) {
          sessions.delete(token)
          return fail(401, 'Nicht angemeldet.')
        }
        return ask(question, response)
      }
      case 'POST /notebooks/:id/sources': {
        const form = await body.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return fail(400, 'Die Datei fehlt.')
        const kind = /\.pdf$/i.test(file.name) ? 'pdf' : 'txt'
        const bytes = new Uint8Array(await file.arrayBuffer())
        const hash = createHash('sha256').update(bytes).digest('hex')
        const same = [...files].find(([, stored]) => stored.hash === hash)
        const known = same && findVersion(same[0])
        if (known) return fail(409, `Dieser Inhalt liegt schon als „${known.source.title}“ vor.`)
        const sourceId = form.get('sourceId')
        let source = notebook.sources.find((s) => s.id === sourceId)
        if (!source) {
          source = {
            id: randomUUID(),
            title: file.name.replace(/\.[^.]+$/, ''),
            versions: [],
            suggestion: null,
          }
          notebook.sources.push(source)
        }
        const version: VersionView = {
          id: randomUUID(),
          fileName: file.name,
          kind,
          createdAt: new Date().toISOString(),
          selected: false,
          documentTextId: null,
          pagesWithoutText: [],
          import: {
            status: 'wartet',
            step: 'registrieren',
            done: 0,
            total: 1,
            error: null,
            retryable: false,
          },
        }
        files.set(version.id, { bytes, hash, failOnce: file.name.includes('kaputt') })
        source.versions.unshift(version)
        notebook.revision++
        void runImport(source, version)
        return reply(202, notebook)
      }
      case 'POST /versions/:id/retry': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        found.version.import.status = 'wartet'
        void runImport(found.source, found.version)
        return reply(202, notebook)
      }
      case 'PATCH /versions/:id': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        found.version.selected = ((await body.json()) as { selected: boolean }).selected
        notebook.revision++
        return reply(200, notebook)
      }
      case 'GET /versions/:id/original': {
        const found = findVersion(id)
        const stored = files.get(id)
        if (!found || !stored) return fail(404, 'Original nicht gefunden.')
        const type = found.version.kind === 'pdf' ? 'application/pdf' : 'text/plain; charset=utf-8'
        response.writeHead(200, { 'Content-Type': type, 'Content-Length': stored.bytes.length })
        response.end(stored.bytes)
        return
      }
      case 'GET /texts/:id': {
        const text = texts.get(id)
        return text ? reply(200, text) : fail(404, 'Text nicht gefunden.')
      }
      case 'DELETE /sources/:id': {
        const source = notebook.sources.find((s) => s.id === id)
        if (!source) return fail(404, 'Quelle nicht gefunden.')
        notebook.sources = notebook.sources.filter((s) => s !== source)
        notebook.revision++
        const gone = new Set(source.versions.map((version) => version.documentTextId))
        for (const version of source.versions) {
          files.delete(version.id)
          texts.delete(version.documentTextId ?? '')
        }
        for (const answer of answers)
          for (const citation of answer.segments.flatMap((segment) => segment.citations))
            if (gone.has(citation.documentTextId)) citation.documentTextId = null
        return reply(200, notebook)
      }
      default:
        return fail(404, 'Unbekannter Pfad.')
    }
  }
}

async function readBody(request: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = []
  for await (const chunk of request) chunks.push(chunk as Uint8Array)
  return new Uint8Array(Buffer.concat(chunks))
}
