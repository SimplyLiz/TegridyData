import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { HttpBindings } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import type { Answers } from '../answer/answers.ts'
import type { KnowledgeQueue } from '../claims/queue.ts'
import { knowledgeDiffView, knowledgeView, runView } from '../claims/view.ts'
import type { ImportQueue } from '../import/queue.ts'
import type { Log } from '../log.ts'
import type {
  AnswerView,
  ChatView,
  DataFlow,
  DocumentTextView,
  FileKind,
  LegalView,
  NotebookView,
  Operator,
  SessionView,
} from '../shared/api.ts'
import type { KnowledgeDiffView, KnowledgeRunView, KnowledgeView } from '../shared/knowledge.ts'
import { fileTitle } from '../shared/title.ts'
import { hashBytes, type OriginalFiles } from '../store/files.ts'
import type { Store, User } from '../store/store.ts'
import { type AdminDeps, adminRoutes } from './admin-routes.ts'
import { detectKind } from './file-kind.ts'
import { type ErrorCode, fail, readJson, refuse } from './http.ts'
import { LoginLimits } from './login-limit.ts'
import { NO_PASSWORD, passwordCheck } from './password.ts'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
/** Platz für die Multipart-Hülle um die Datei. */
const MULTIPART_OVERHEAD = 64 * 1024
const MAX_JSON_BYTES = 64 * 1024
const SESSION_SECONDS = 30 * 24 * 60 * 60
const COOKIE = 'ancs_session'

export interface AppDeps {
  store: Store
  files: OriginalFiles
  imports: ImportQueue
  answers: Answers
  /** null: Es ist kein Modell zum Erschließen eingerichtet. */
  knowledge: KnowledgeQueue | null
  /** Dateitypen, für die es einen Extractor gibt. */
  kinds: FileKind[]
  admin: AdminDeps
  /** Daraus entsteht der Datenschutzhinweis in der Oberfläche. */
  dataFlow: DataFlow
  /** Für Impressum und Datenschutz. null oder fehlend: Der Betreiber hat nichts eingetragen. */
  operator?: Operator | null
  /** false nur für http ohne TLS, siehe ANCS_INSECURE_COOKIE. */
  secureCookie: boolean
  /** true nur hinter einem eigenen Reverse Proxy: Dann zählt der letzte Eintrag in X-Forwarded-For. */
  trustProxy: boolean
  /** Gebaute Oberfläche. */
  webRoot: string
  log: Log
}

/** `user` setzt der Schutz unter /api. Offene Routen lesen ihn nicht. */
export type Env = { Bindings: HttpBindings; Variables: { user: User } }

const loginBody = z.object({
  name: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(1024),
})
const selectBody = z.object({ selected: z.boolean() })
const questionBody = z.object({ question: z.string().trim().min(1).max(4000) })
const suggestionBody = z.object({ accept: z.boolean() })
const confirmBody = z.object({ knownRelationIds: z.array(z.string()) })
const decisionBase = confirmBody.extend({
  reason: z
    .string()
    .trim()
    .max(2000)
    .nullable()
    .transform((reason) => reason || null),
  replaces: z.string().optional(),
})
const decisionBody = z
  .discriminatedUnion('kind', [
    decisionBase.extend({
      kind: z.literal('verworfen'),
      claimIds: z.tuple([z.string(), z.string()]),
    }),
    decisionBase.extend({
      kind: z.literal('vorrang'),
      preferredId: z.string(),
      otherId: z.string(),
    }),
  ])
  .refine((d) =>
    d.kind === 'verworfen' ? d.claimIds[0] !== d.claimIds[1] : d.preferredId !== d.otherId,
  )
/** Einzeilig und ohne unsichtbare Steuerzeichen, sonst wären zwei Namen nicht zu unterscheiden. */
const nameBody = z.object({
  name: z
    .string()
    .transform((name) =>
      name
        .normalize('NFC')
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
        .trim(),
    )
    .pipe(z.string().min(1).max(100)),
})

const MIME_TYPES: Record<FileKind, string> = {
  txt: 'text/plain; charset=utf-8',
  // Kein text/markdown: Der Browser soll nie mehr als Text darin sehen.
  md: 'text/plain; charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
}

/** Nur zur Anzeige: letzter Pfadteil, ohne Steuer- und Richtungszeichen. */
function displayName(raw: string): string {
  const name = raw
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .split(/[/\\]/)
    .at(-1)
    ?.trim()
  return Array.from(name || 'Ohne Namen')
    .slice(0, 200)
    .join('')
}

export function createApp(deps: AppDeps): Hono<Env> {
  const { store, log } = deps
  const limit = new LoginLimits()
  const app = new Hono<Env>()

  // Das Token ist zufällig und lang, ein einfacher Hash genügt.
  const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')
  const userOf = (c: Context<Env>): User | null => {
    const token = getCookie(c, COOKIE)
    return token === undefined ? null : store.sessionUser(tokenHash(token))
  }
  const sessionView = (user: User | null): SessionView => ({
    loggedIn: user !== null,
    user: user && { name: user.name, admin: user.admin },
    dataFlow: user && deps.dataFlow,
  })
  const clientAddress = (c: Context<Env>) => {
    const forwarded = deps.trustProxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()
    return forwarded || (getConnInfo(c).remote.address ?? 'unbekannt')
  }
  // Jede ID aus einer Anfrage geht durch eine dieser Funktionen. Fremdes und Fehlendes sehen gleich aus.
  const isMine = (c: Context<Env>, notebookId: string | null | undefined) =>
    typeof notebookId === 'string' && store.isOwner(c.get('user').id, notebookId)
  const notebookOr404 = (c: Context<Env>, id: string): NotebookView =>
    (isMine(c, id) ? store.notebook(id) : null) ?? refuse(404, 'Dieses Notebook gibt es nicht.')
  const chatOr404 = (c: Context<Env>, id: string): ChatView => {
    const chat = store.chat(id)
    return chat && isMine(c, chat.notebookId) ? chat : refuse(404, 'Diesen Chat gibt es nicht.')
  }
  const versionOr404 = (c: Context<Env>, id: string) => {
    const version = store.version(id)
    return version && isMine(c, version.notebookId)
      ? version
      : refuse(404, 'Diese Fassung gibt es nicht.')
  }
  const sourceOr404 = (c: Context<Env>, id: string): string =>
    isMine(c, store.notebookOfSource(id)) ? id : refuse(404, 'Diese Quelle gibt es nicht.')

  app.onError((error, c) => {
    if (error instanceof HTTPException) return fail(c, error.status as ErrorCode, error.message)
    log(`${c.req.method} ${c.req.path}`, error)
    return fail(c, 500, 'Interner Fehler.')
  })

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // wasm: pdf.js dekodiert manche Bildformate damit, im Worker von eigener Herkunft.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        workerSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      xFrameOptions: 'DENY',
      // Bei `no-referrer` schicken Browser je nach Anfrageart `Origin: null`, das scheitert an der Prüfung.
      referrerPolicy: 'same-origin',
      strictTransportSecurity: deps.secureCookie,
    }),
  )

  // --- Schutz für alles unter /api ---

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      // Nur der Host zählt: Hinter dem Proxy endet TLS vorher, das Schema weicht dann ab.
      const origin = c.req.header('origin')
      const host = origin && URL.canParse(origin) ? new URL(origin).host : null
      if (!host || host !== new URL(c.req.url).host) {
        return fail(c, 403, 'Anfrage von fremder Herkunft abgelehnt.')
      }
    }
    const open = ['/api/session', '/api/login', '/api/legal'].includes(c.req.path)
    if (!open) {
      const user = userOf(c)
      if (!user) return fail(c, 401, 'Bitte anmelden.')
      c.set('user', user)
    }
    return next()
  })

  const upload = /^\/api\/notebooks\/[^/]+\/sources$/
  const tooLarge = (c: Context) => fail(c, 413, 'Die Anfrage ist zu groß.')
  const jsonLimit = bodyLimit({ maxSize: MAX_JSON_BYTES, onError: tooLarge })
  const uploadLimit = bodyLimit({
    maxSize: MAX_FILE_BYTES + MULTIPART_OVERHEAD,
    onError: (c) => fail(c, 413, 'Die Datei ist größer als 20 MB.'),
  })
  app.use('/api/*', (c, next) => (upload.test(c.req.path) ? uploadLimit : jsonLimit)(c, next))

  // --- Login ---

  // Ohne Sitzung, aber nur Betreiber und Datenfluss: nichts, was ein Konto oder Inhalte berührt.
  app.get('/api/legal', (c) =>
    c.json<LegalView>({ operator: deps.operator ?? null, dataFlow: deps.dataFlow }),
  )

  app.get('/api/session', (c) => c.json<SessionView>(sessionView(userOf(c))))

  app.post('/api/login', async (c) => {
    const { name, password } = await readJson(c, loginBody)
    const address = clientAddress(c)
    const wait = limit.attempt(address, name)
    if (wait > 0) {
      c.header('Retry-After', String(wait))
      return fail(c, 429, 'Zu viele Fehlversuche. Bitte später erneut versuchen.')
    }
    const user = store.userByName(name)
    const matches = await passwordCheck(user?.passwordHash ?? NO_PASSWORD)(password)
    if (!user || !matches) return fail(c, 401, 'Name oder Passwort ist falsch.')
    limit.success(address, name)
    const token = randomBytes(32).toString('base64url')
    store.createSession(tokenHash(token), user.id, Date.now() + SESSION_SECONDS * 1000)
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Strict',
      secure: deps.secureCookie,
      path: '/',
      maxAge: SESSION_SECONDS,
    })
    return c.json<SessionView>(sessionView(user))
  })

  app.post('/api/logout', (c) => {
    store.deleteSession(tokenHash(getCookie(c, COOKIE) ?? ''))
    deleteCookie(c, COOKIE, { path: '/', secure: deps.secureCookie })
    return c.json<SessionView>(sessionView(null))
  })

  // --- Notebooks und Quellen ---

  app.get('/api/notebooks', (c) => c.json<NotebookView[]>(store.notebooksOf(c.get('user').id)))

  app.post('/api/notebooks', async (c) => {
    const { name } = await readJson(c, nameBody)
    return c.json<NotebookView>(store.createNotebook(name, c.get('user').id), 201)
  })

  app.patch('/api/notebooks/:id', async (c) => {
    const { name } = await readJson(c, nameBody)
    const { id } = notebookOr404(c, c.req.param('id'))
    store.renameNotebook(id, name)
    return c.json<NotebookView>(notebookOr404(c, id))
  })

  app.delete('/api/notebooks/:id', (c) => {
    const unused = store.deleteNotebook(notebookOr404(c, c.req.param('id')).id)
    if (!unused) return fail(c, 409, 'Das letzte Notebook lässt sich nicht löschen.')
    for (const hash of unused) deps.files.remove(hash)
    deps.knowledge?.sourcesChanged()
    return c.json<NotebookView[]>(store.notebooksOf(c.get('user').id))
  })

  app.get('/api/notebooks/:id', (c) => c.json<NotebookView>(notebookOr404(c, c.req.param('id'))))

  app.post('/api/notebooks/:id/sources', async (c) => {
    const notebook = notebookOr404(c, c.req.param('id'))
    if (!/^multipart\/form-data\b/i.test(c.req.header('content-type') ?? '')) {
      return fail(c, 415, 'Erwartet wird multipart/form-data.')
    }
    const form = await c.req.formData().catch(() => null)
    const file = form?.get('file')
    const sourceId = form?.get('sourceId') ?? null
    if (!(file instanceof File) || sourceId instanceof File) {
      return fail(c, 400, 'Die Anfrage enthält keine Datei.')
    }
    if (file.size > MAX_FILE_BYTES) return fail(c, 413, 'Die Datei ist größer als 20 MB.')
    if (file.size === 0) return fail(c, 400, 'Die Datei ist leer.')

    const bytes = new Uint8Array(await file.arrayBuffer())
    const fileName = displayName(file.name)
    const kind = detectKind(bytes, fileName)
    if (!kind || !deps.kinds.includes(kind)) {
      return fail(
        c,
        415,
        'Dieser Dateityp wird nicht unterstützt. Möglich sind PDF, DOCX, Markdown und Text.',
      )
    }

    // Ab hier bis zum Eintrag ohne await, sonst könnte ein Löschen die Datei dazwischen entfernen.
    // Während der Übertragung kann das Notebook selbst gelöscht worden sein.
    notebookOr404(c, notebook.id)
    const hash = hashBytes(bytes)
    deps.files.write(hash, bytes)
    const result = store.registerVersion({
      notebookId: notebook.id,
      sourceId,
      title: fileTitle(fileName),
      fileName,
      kind,
      hash,
    })
    if (!result.ok) {
      if (!store.usedHashes().has(hash)) deps.files.remove(hash)
      return result.reason === 'doppelt'
        ? fail(c, 409, `Diese Datei gibt es hier schon: „${result.fileName}“.`)
        : fail(c, 404, 'Diese Quelle gibt es nicht.')
    }
    deps.imports.wake(notebook.id)
    return c.json<NotebookView>(notebookOr404(c, notebook.id), 202)
  })

  app.delete('/api/sources/:id', (c) => {
    const deleted = store.deleteSource(sourceOr404(c, c.req.param('id')))
    if (!deleted) return fail(c, 404, 'Diese Quelle gibt es nicht.')
    for (const hash of deleted.unusedHashes) deps.files.remove(hash)
    deps.knowledge?.sourcesChanged()
    return c.json<NotebookView>(notebookOr404(c, deleted.notebookId))
  })

  app.post('/api/sources/:id/suggestion', async (c) => {
    const { accept } = await readJson(c, suggestionBody)
    const result = store.resolveSuggestion(sourceOr404(c, c.req.param('id')), accept)
    if (result.ok) {
      // Mit anderer Vorgängerin stimmen Übernahme und Prüfung des alten Laufs nicht mehr.
      for (const versionId of result.versionIds) deps.knowledge?.enqueue(versionId, true)
      return c.json<NotebookView>(notebookOr404(c, result.notebookId))
    }
    return result.reason === 'quelle_fehlt'
      ? fail(c, 404, 'Diese Quelle gibt es nicht.')
      : fail(c, 409, 'Für diese Quelle gibt es keinen offenen Vorschlag.')
  })

  app.post('/api/versions/:id/retry', (c) => {
    const version = versionOr404(c, c.req.param('id'))
    if (!store.retryImport(version.id)) return fail(c, 409, 'Dieser Import ist nicht gescheitert.')
    deps.imports.wake(version.notebookId)
    return c.json<NotebookView>(notebookOr404(c, version.notebookId), 202)
  })

  app.patch('/api/versions/:id', async (c) => {
    const { selected } = await readJson(c, selectBody)
    const version = versionOr404(c, c.req.param('id'))
    if (selected && !version.published) {
      return fail(c, 409, 'Diese Fassung ist noch nicht durchsuchbar.')
    }
    store.setSelected(version, selected)
    return c.json<NotebookView>(notebookOr404(c, version.notebookId))
  })

  app.get('/api/versions/:id/original', async (c) => {
    const version = versionOr404(c, c.req.param('id'))
    const bytes = await deps.files.read(version.hash)
    c.header('Content-Type', MIME_TYPES[version.kind])
    const encoded = encodeURIComponent(version.fileName.toWellFormed()).replace(
      /['()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    c.header('Content-Disposition', `attachment; filename*=UTF-8''${encoded}`)
    return c.body(new Uint8Array(bytes))
  })

  app.get('/api/texts/:id', (c) => {
    const id = c.req.param('id')
    const text = isMine(c, store.notebookOfText(id)) ? store.documentText(id) : null
    return c.json<DocumentTextView>(text ?? refuse(404, 'Diesen Text gibt es nicht.'))
  })

  // --- Wissen ---

  const available = deps.knowledge !== null

  app.get('/api/notebooks/:id/knowledge', (c) =>
    c.json<KnowledgeView>(knowledgeView(store, notebookOr404(c, c.req.param('id')), available)),
  )

  app.get('/api/versions/:id/diff', (c) =>
    c.json<KnowledgeDiffView>(
      knowledgeDiffView(store, versionOr404(c, c.req.param('id')), available),
    ),
  )

  app.post('/api/versions/:id/knowledge/retry', (c) => {
    const { id } = versionOr404(c, c.req.param('id'))
    const run = deps.knowledge?.retry(id) ? runView(store, id, available) : null
    if (!run) return fail(c, 409, 'Für diese Fassung gibt es nichts zu wiederholen.')
    return c.json<KnowledgeRunView>(run, 202)
  })

  /** Gibt das Notebook zurück. Danach ohne await schreiben, sonst gilt die Prüfung nicht mehr. */
  const requireOpenDecision = (
    c: Context<Env>,
    id: string,
    notebookId = store.claims.notebookOfDecision(id),
  ): string => {
    const decision =
      notebookId !== null && isMine(c, notebookId)
        ? store.claims.decisions(notebookId).find((d) => d.id === id)
        : null
    if (!decision || notebookId === null) return refuse(404, 'Diese Entscheidung gibt es nicht.')
    if (decision.revoked) return refuse(409, 'Diese Entscheidung ist schon widerrufen.')
    return notebookId
  }
  const knowledgeOf = (c: Context<Env>, notebookId: string) =>
    knowledgeView(store, notebookOr404(c, notebookId), available)

  app.post('/api/notebooks/:id/decisions', async (c) => {
    const { replaces = null, ...decision } = await readJson(c, decisionBody)
    const { id } = notebookOr404(c, c.req.param('id'))
    if (replaces !== null) requireOpenDecision(c, replaces, id)
    if (store.claims.createDecision(id, decision, replaces) === null) {
      return fail(c, 404, 'Eine der beiden Aussagen gibt es nicht mehr.')
    }
    return c.json<KnowledgeView>(knowledgeOf(c, id), 201)
  })

  app.post('/api/decisions/:id/confirm', async (c) => {
    const { knownRelationIds } = await readJson(c, confirmBody)
    const id = c.req.param('id')
    const notebookId = requireOpenDecision(c, id)
    store.claims.confirmDecision(id, knownRelationIds)
    return c.json<KnowledgeView>(knowledgeOf(c, notebookId))
  })

  app.delete('/api/decisions/:id', (c) => {
    const id = c.req.param('id')
    const notebookId = requireOpenDecision(c, id)
    store.claims.revokeDecision(id)
    return c.json<KnowledgeView>(knowledgeOf(c, notebookId))
  })

  // --- Chats und Fragen ---

  app.get('/api/notebooks/:id/chats', (c) =>
    c.json<ChatView[]>(store.chats(notebookOr404(c, c.req.param('id')).id)),
  )

  app.post('/api/notebooks/:id/chats', (c) =>
    c.json<ChatView>(store.createChat(notebookOr404(c, c.req.param('id')).id), 201),
  )

  app.patch('/api/chats/:id', async (c) => {
    const { name } = await readJson(c, nameBody)
    const { id } = chatOr404(c, c.req.param('id'))
    store.renameChat(id, name)
    return c.json<ChatView>(chatOr404(c, id))
  })

  app.delete('/api/chats/:id', (c) => {
    const chat = chatOr404(c, c.req.param('id'))
    store.deleteChat(chat)
    return c.json<ChatView[]>(store.chats(chat.notebookId))
  })

  app.get('/api/chats/:id/answers', (c) =>
    c.json<AnswerView[]>(deps.answers.list(chatOr404(c, c.req.param('id')))),
  )

  app.post('/api/chats/:id/questions', async (c) => {
    const { question } = await readJson(c, questionBody)
    const chat = chatOr404(c, c.req.param('id'))
    const client = new AbortController()
    const request = c.req.raw.signal
    if (request.aborted) client.abort()
    request.addEventListener('abort', () => client.abort(), { once: true })
    // Damit ein Reverse Proxy den Strom nicht sammelt.
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => client.abort())
      try {
        await deps.answers.ask(chat, question, client.signal, (event) =>
          stream.writeSSE({ event: event.type, data: JSON.stringify(event) }),
        )
      } catch (error) {
        log('Frage gescheitert', error)
      }
    })
  })

  app.route(
    '/api/admin',
    adminRoutes({
      ...deps.admin,
      store: store.admin,
      secureCookie: deps.secureCookie,
      sessionHash: (c) => tokenHash(getCookie(c, COOKIE) ?? ''),
      clientAddress,
    }),
  )

  app.all('/api/*', (c) => fail(c, 404, 'Diesen Pfad gibt es nicht.'))

  // --- Oberfläche ---

  if (existsSync(join(deps.webRoot, 'index.html'))) {
    app.use(
      serveStatic({
        root: deps.webRoot,
        onFound: (path, c) => {
          // Vite benennt Dateien in assets/ nach ihrem Inhalt.
          const hashed = path.startsWith(join(deps.webRoot, 'assets'))
          c.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
        },
      }),
    )
    // Pfade der Oberfläche ohne eigene Datei bekommen die Startseite, fehlende Dateien 404.
    app.get('*', async (c, next) => {
      if (/\.[^/]*$/.test(c.req.path)) return next()
      c.header('Cache-Control', 'no-cache')
      return serveStatic({ path: join(deps.webRoot, 'index.html') })(c, next)
    })
  }
  app.notFound((c) => fail(c, 404, 'Diesen Pfad gibt es nicht.'))

  return app
}
