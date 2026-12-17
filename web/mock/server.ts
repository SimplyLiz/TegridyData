import { createHash, randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {
  AnswerSegment,
  AnswerStreamEvent,
  AnswerView,
  ChatView,
  CitationView,
  DocumentTextView,
  FileKind,
  ImportStep,
  NotebookView,
  SessionView,
  SourceView,
  VersionView,
} from '../../src/shared/api.ts'
import type { DecisionRequest } from '../../src/shared/knowledge.ts'
import { createAdminMock } from './admin.ts'
import { extractDocx, extractPdf } from './extract.ts'
import { KnowledgeMock } from './knowledge.ts'

/**
 * API-Attrappe im Speicher, nur für Entwicklung und e2e. Passwort: `mock`.
 * Sonderfälle über Wörter in der Frage: !fehler !leer !teilweise !abbruch !sprachmodell !langsam !session.
 * Der Admin-Bereich steht in admin.ts.
 * Vorschlag „neue Fassung“: Name gleich bis auf Ziffern und „v2“ oder „neu“, sonst viele gleiche Wörter.
 * Eine Datei mit „kaputt“ im Namen scheitert beim Lesen, beim Wiederholen klappt sie.
 * Wissen (knowledge.ts) kennt die Dokumente aus demo/novara. Eine Datei mit „stockt“ im Namen scheitert
 * beim Erschließen. Wörter im Namen des Notebooks: !ohne-modell (nichts eingerichtet), !wissensfehler,
 * !langsam und !ohne-wissen (Server ohne Wissensfunktionen).
 */
const password = process.env.ANCS_MOCK_PASSWORD ?? 'mock'
const sessionView = (name: string | undefined): SessionView => ({
  loggedIn: name !== undefined,
  user: name === undefined ? null : { name, admin: process.env.ANCS_MOCK_ADMIN !== 'aus' },
  dataFlow:
    name === undefined ? null : { search: 'openai', answers: 'anthropic', knowledge: 'anthropic' },
})
const steps: ImportStep[] = ['registrieren', 'lesen', 'zerlegen', 'indexieren']
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface MockChat {
  view: ChatView
  answers: AnswerView[]
}

interface Shelf {
  notebook: NotebookView
  /** Zuletzt benutzte zuerst. */
  chats: MockChat[]
}

const newChat = (notebookId: string): MockChat => ({
  view: { id: randomUUID(), notebookId, name: null },
  answers: [],
})

const newShelf = (name: string): Shelf => {
  const id = randomUUID()
  return { notebook: { id, name, revision: 1, sources: [] }, chats: [newChat(id)] }
}

const kindOf = (fileName: string): FileKind | null => {
  const ending = /\.([^.]+)$/.exec(fileName.toLowerCase())?.[1]
  if (ending === 'markdown') return 'md'
  return ending === 'pdf' || ending === 'docx' || ending === 'md' || ending === 'txt'
    ? ending
    : null
}

const contentTypes: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
}

const plainName = (title: string) =>
  title
    .toLowerCase()
    .replace(/[-_ ]+(v?\d+|neu)\b/g, '')
    .trim()
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])

interface Stored {
  bytes: Uint8Array
  hash: string
  failOnce: boolean
}

export function createMock() {
  let shelves = [newShelf('Norvelt Kältetechnik')]
  const files = new Map<string, Stored>()
  const texts = new Map<string, DocumentTextView>()
  /** Token zum Namen. Jeder Name geht, alle sehen dieselben Notebooks. */
  const sessions = new Map<string, string>()
  const admin = createAdminMock()
  const knowledge = new KnowledgeMock(texts)
  const withoutKnowledge = (notebook: NotebookView) => notebook.name.includes('!ohne-wissen')
  const complete = (notebook: NotebookView, answer: AnswerView): AnswerView =>
    withoutKnowledge(notebook)
      ? answer
      : { ...answer, knowledge: knowledge.answer(notebook, answer) }

  const findVersion = (id: string) => {
    for (const { notebook } of shelves)
      for (const source of notebook.sources) {
        const version = source.versions.find((v) => v.id === id)
        if (version) return { notebook, source, version }
      }
    return null
  }

  const findSource = (id: string) => {
    for (const shelf of shelves) {
      const source = shelf.notebook.sources.find((s) => s.id === id)
      if (source) return { ...shelf, source }
    }
    return null
  }

  function suggest(notebook: NotebookView, source: SourceView): SourceView['suggestion'] {
    const textOf = ({ versions }: SourceView) => texts.get(versions[0]?.documentTextId ?? '')?.text
    const own = wordsOf(textOf(source) ?? '')
    for (const other of notebook.sources.slice(0, notebook.sources.indexOf(source))) {
      const text = textOf(other)
      if (text === undefined) continue
      const suggestion = { sourceId: other.id, title: other.title }
      if (plainName(other.title) === plainName(source.title))
        return { ...suggestion, reason: 'name' }
      const words = wordsOf(text)
      const shared = [...own].filter((word) => words.has(word)).length
      if (shared / (own.size + words.size - shared) > 0.7)
        return { ...suggestion, reason: 'inhalt' }
    }
    return null
  }

  function forget(source: SourceView) {
    for (const version of source.versions) {
      files.delete(version.id)
      texts.delete(version.documentTextId ?? '')
    }
  }

  async function runImport(notebook: NotebookView, source: SourceView, version: VersionView) {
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
            : {
                text:
                  version.kind === 'docx'
                    ? extractDocx(stored.bytes)
                    : new TextDecoder().decode(stored.bytes),
                boxes: [],
                pages: [],
              }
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
    if (source.versions.length === 1) source.suggestion = suggest(notebook, source)
    notebook.revision++
    if (!withoutKnowledge(notebook)) void knowledge.run(notebook, version)
  }

  function search(notebook: NotebookView, question: string): AnswerSegment[] {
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
          kind: document.kind,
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

  /** Wie `formulated`, aber mit Auszeichnungen, in denen Belege mitten im Absatz enden. */
  function formatted(found: AnswerSegment[]): AnswerSegment[] {
    const cited = found[0]?.citations ?? []
    const plain = (text: string) => ({ text, citations: [], invalidCitation: false })
    return [
      plain('## Kurz gesagt\n\n'),
      { text: 'Norvelt Monitor kostet **62 € netto**', citations: cited, invalidCitation: false },
      plain(' je Monat. Das gilt für alle Mitarbeiter*innen und Kolleg*innen im Vertrieb.\n\n'),
      {
        text: '| Tarif | Preis |\n|---|--:|\n| Standard | 62 € |\n',
        citations: cited,
        invalidCitation: false,
      },
      { text: '| Einstieg | 49 € |\n\n', citations: cited, invalidCitation: false },
      {
        text: '1. Vertrag prüfen\n   - Laufzeit\n   - Kündigungsfrist\n',
        citations: cited,
        invalidCitation: false,
      },
      { text: '2. Preis bestätigen\n\n', citations: [], invalidCitation: true },
      plain('> Die Alarmierung per SMS ist enthalten.\n\nDie Kennung lautet `KZ-12`.'),
    ]
  }

  const findChat = (id: string) => {
    for (const shelf of shelves) {
      const chat = shelf.chats.find((other) => other.view.id === id)
      if (chat) return { shelf, chat }
    }
    return null
  }

  async function ask(shelf: Shelf, chat: MockChat, question: string, response: ServerResponse) {
    const { notebook } = shelf
    const { answers } = chat
    chat.view.name ??= question.replace(/\s+/g, ' ').trim().slice(0, 100)
    shelf.chats = [chat, ...shelf.chats.filter((other) => other !== chat)]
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
      const found = search(notebook, question)
      const segments =
        found.length === 0
          ? [{ text: 'Keine passende Stelle gefunden.', citations: [], invalidCitation: false }]
          : asked('sprachmodell')
            ? asked('gestaltet')
              ? formatted(found)
              : (knowledge.formulate(notebook, question) ?? formulated(found))
            : found
      for (const piece of segments
        .map((s) => s.text)
        .join('')
        .match(/[\s\S]{1,24}/gu) ?? []) {
        emit({ type: 'text', text: piece })
        await wait(asked('langsam') ? 200 : 15)
        if (asked('abbruch')) break
        // Wie der echte Server: Hört niemand mehr zu, endet die Antwort unvollständig.
        if (response.destroyed) {
          answer.status = 'unvollstaendig'
          answer.error = 'Die Verbindung wurde während der Antwort getrennt.'
          return
        }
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
    emit({ type: 'final', answer: complete(notebook, answer) })
    response.end()
  }

  return async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://mock')
    const path = url.pathname.replace(/^\/api/, '')
    const route = `${request.method} ${path.replace(/^(\/(?:notebooks|chats|versions|sources|texts|decisions))\/[^/]+/, '$1/:id')}`
    const id = path.split('/')[2] ?? ''
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      response.end(JSON.stringify(body))
    }
    const shelf = shelves.find((other) => other.notebook.id === id)
    const foundChat = findChat(id)
    const noChat = () => fail(404, 'Diesen Chat gibt es nicht.')
    const noShelf = () => fail(404, 'Dieses Notebook gibt es nicht.')
    const validName = async () => {
      const { name } = (await body.json()) as { name?: unknown }
      const trimmed = typeof name === 'string' ? name.trim() : ''
      return trimmed.length >= 1 && trimmed.length <= 100 ? trimmed : null
    }
    const badName = () => fail(400, 'Der Name braucht 1 bis 100 Zeichen.')
    const fail = (status: number, error: string) => reply(status, { error })
    const token = /ancs_mock=([^;]+)/.exec(request.headers.cookie ?? '')?.[1] ?? ''
    const body = new Request('http://mock', {
      method: 'POST',
      headers: { 'Content-Type': request.headers['content-type'] ?? 'text/plain' },
      body: await readBody(request),
    })

    if (route === 'GET /session') return reply(200, sessionView(sessions.get(token)))
    if (route === 'POST /login') {
      const input = (await body.json()) as { name?: string; password?: string }
      if (!input.name || input.password !== password)
        return fail(401, 'Name oder Passwort ist falsch.')
      const next = randomUUID()
      sessions.set(next, input.name)
      const cookie = `ancs_mock=${next}; Path=/; HttpOnly; SameSite=Strict`
      return reply(200, sessionView(input.name), { 'Set-Cookie': cookie })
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
        return reply(200, sessionView(undefined))
      case 'GET /notebooks':
        return reply(
          200,
          shelves.map(({ notebook }) => notebook),
        )
      case 'POST /notebooks': {
        const name = await validName()
        if (!name) return badName()
        const created = newShelf(name)
        shelves.push(created)
        return reply(201, created.notebook)
      }
      case 'GET /notebooks/:id':
        return shelf ? reply(200, shelf.notebook) : noShelf()
      case 'PATCH /notebooks/:id': {
        if (!shelf) return noShelf()
        const name = await validName()
        if (!name) return badName()
        shelf.notebook.name = name
        return reply(200, shelf.notebook)
      }
      case 'DELETE /notebooks/:id': {
        if (!shelf) return noShelf()
        if (shelves.length === 1) return fail(409, 'Das letzte Notebook lässt sich nicht löschen.')
        shelves = shelves.filter((other) => other !== shelf)
        shelf.notebook.sources.forEach(forget)
        return reply(
          200,
          shelves.map(({ notebook }) => notebook),
        )
      }
      case 'GET /notebooks/:id/chats':
        return shelf
          ? reply(
              200,
              shelf.chats.map(({ view }) => view),
            )
          : noShelf()
      case 'POST /notebooks/:id/chats': {
        if (!shelf) return noShelf()
        let chat = shelf.chats.find(({ view }) => view.name === null)
        if (!chat) {
          chat = newChat(id)
          shelf.chats.unshift(chat)
        }
        return reply(201, chat.view)
      }
      case 'PATCH /chats/:id': {
        if (!foundChat) return noChat()
        const name = await validName()
        if (!name) return badName()
        foundChat.chat.view.name = name
        return reply(200, foundChat.chat.view)
      }
      case 'DELETE /chats/:id': {
        if (!foundChat) return noChat()
        const { shelf, chat } = foundChat
        shelf.chats = shelf.chats.filter((other) => other !== chat)
        if (shelf.chats.length === 0) shelf.chats.push(newChat(shelf.notebook.id))
        return reply(
          200,
          shelf.chats.map(({ view }) => view),
        )
      }
      case 'GET /chats/:id/answers':
        return foundChat
          ? reply(
              200,
              foundChat.chat.answers.map((answer) => complete(foundChat.shelf.notebook, answer)),
            )
          : noChat()
      case 'POST /chats/:id/questions': {
        if (!foundChat) return noChat()
        const { question } = (await body.json()) as { question: string }
        if (question.includes('!session')) {
          sessions.delete(token)
          return fail(401, 'Nicht angemeldet.')
        }
        return ask(foundChat.shelf, foundChat.chat, question, response)
      }
      case 'POST /notebooks/:id/sources': {
        if (!shelf) return noShelf()
        const { notebook } = shelf
        const form = await body.formData()
        const file = form.get('file')
        if (!(file instanceof File)) return fail(400, 'Die Datei fehlt.')
        const kind = kindOf(file.name)
        if (!kind) return fail(415, 'Dieser Dateityp wird nicht unterstützt.')
        const bytes = new Uint8Array(await file.arrayBuffer())
        const hash = createHash('sha256').update(bytes).digest('hex')
        const known = notebook.sources.find((other) =>
          other.versions.some((version) => files.get(version.id)?.hash === hash),
        )
        if (known) return fail(409, `Dieser Inhalt liegt schon als „${known.title}“ vor.`)
        const sourceId = form.get('sourceId')
        let source = notebook.sources.find((s) => s.id === sourceId)
        if (!source) {
          source = {
            id: randomUUID(),
            title: file.name.replace(/\.[^.]+$/, ''),
            suggestion: null,
            versions: [],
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
        void runImport(notebook, source, version)
        return reply(202, notebook)
      }
      case 'POST /versions/:id/retry': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        found.version.import.status = 'wartet'
        void runImport(found.notebook, found.source, found.version)
        return reply(202, found.notebook)
      }
      case 'PATCH /versions/:id': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        found.version.selected = ((await body.json()) as { selected: boolean }).selected
        found.notebook.revision++
        return reply(200, found.notebook)
      }
      case 'GET /versions/:id/original': {
        const found = findVersion(id)
        const stored = files.get(id)
        if (!found || !stored) return fail(404, 'Original nicht gefunden.')
        const type = contentTypes[found.version.kind]
        response.writeHead(200, { 'Content-Type': type, 'Content-Length': stored.bytes.length })
        response.end(stored.bytes)
        return
      }
      case 'GET /notebooks/:id/knowledge':
        if (!shelf) return noShelf()
        if (withoutKnowledge(shelf.notebook)) return fail(404, 'Unbekannter Pfad.')
        if (shelf.notebook.name.includes('!wissensfehler'))
          return fail(500, 'Die Datenbank antwortet nicht.')
        return reply(200, knowledge.view(shelf.notebook))
      case 'GET /versions/:id/diff': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        const chats = shelves.find(({ notebook }) => notebook === found.notebook)?.chats ?? []
        const answers = chats.flatMap(({ view, answers }) =>
          answers.map((answer) => ({ chatId: view.id, answer })),
        )
        return reply(200, knowledge.diff(found.notebook, found.source, found.version, answers))
      }
      case 'POST /versions/:id/knowledge/retry': {
        const found = findVersion(id)
        if (!found) return fail(404, 'Fassung nicht gefunden.')
        return knowledge.retry(found.notebook, found.version)
          ? reply(202, knowledge.view(found.notebook))
          : fail(409, 'Für diese Fassung gibt es nichts zu wiederholen.')
      }
      case 'POST /notebooks/:id/decisions': {
        if (!shelf) return noShelf()
        const view = knowledge.decide(shelf.notebook, (await body.json()) as DecisionRequest)
        return view
          ? reply(201, view)
          : fail(409, 'Der Konflikt hat sich inzwischen geändert. Bitte sieh ihn dir erneut an.')
      }
      case 'POST /decisions/:id/confirm':
      case 'DELETE /decisions/:id': {
        const notebooks = shelves.map(({ notebook }) => notebook)
        const view =
          request.method === 'DELETE'
            ? knowledge.revoke(notebooks, id)
            : knowledge.confirm(
                notebooks,
                id,
                ((await body.json()) as { knownRelationIds: string[] }).knownRelationIds,
              )
        return view ? reply(200, view) : fail(404, 'Diese Entscheidung gibt es nicht mehr.')
      }
      case 'GET /texts/:id': {
        const text = texts.get(id)
        return text ? reply(200, text) : fail(404, 'Text nicht gefunden.')
      }
      case 'DELETE /sources/:id': {
        const found = findSource(id)
        if (!found) return fail(404, 'Quelle nicht gefunden.')
        const { notebook, chats, source } = found
        notebook.sources = notebook.sources.filter((s) => s !== source)
        notebook.revision++
        const gone = new Set(source.versions.map((version) => version.documentTextId))
        for (const other of notebook.sources)
          if (other.suggestion?.sourceId === id) other.suggestion = null
        forget(source)
        for (const answer of chats.flatMap((chat) => chat.answers))
          for (const citation of answer.segments.flatMap((segment) => segment.citations))
            if (gone.has(citation.documentTextId)) citation.documentTextId = null
        return reply(200, notebook)
      }
      case 'POST /sources/:id/suggestion': {
        const found = findSource(id)
        if (!found?.source.suggestion) return fail(409, 'Es gibt keinen offenen Vorschlag.')
        const { notebook, source } = found
        const { accept } = (await body.json()) as { accept: boolean }
        const older = notebook.sources.find((s) => s.id === source.suggestion?.sourceId)
        source.suggestion = null
        if (accept && older) {
          for (const version of older.versions) version.selected = false
          older.versions.unshift(...source.versions)
          notebook.sources = notebook.sources.filter((s) => s !== source)
          notebook.revision++
        }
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
