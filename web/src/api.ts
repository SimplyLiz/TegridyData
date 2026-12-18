import type {
  AnswerStreamEvent,
  AnswerView,
  ApiError,
  ChatView,
  DocumentTextView,
  LegalView,
  NotebookView,
  SessionView,
} from '../../src/shared/api.ts'
import type {
  DecisionRequest,
  KnowledgeDiffView,
  KnowledgeView,
} from '../../src/shared/knowledge.ts'
import { SseParser } from './lib/sse.ts'

/** status 0: Der Server war nicht erreichbar oder die Verbindung riss ab. */
export class ApiFailure extends Error {
  override name = 'ApiFailure'
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function messageOf(error: unknown): string {
  return error instanceof ApiFailure ? error.message : 'Unerwarteter Fehler in der Oberfläche.'
}

let onSessionLost: () => void = () => {}
export function setSessionLostHandler(handler: () => void): void {
  onSessionLost = handler
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, { credentials: 'same-origin', ...init })
  } catch {
    throw new ApiFailure(0, 'Der Server ist nicht erreichbar.')
  }
  if (response.ok) return response
  // Ein 401 beim Login heißt „Name oder Passwort falsch“, überall sonst „Session abgelaufen“.
  if (response.status === 401 && path !== '/login') onSessionLost()
  const body = (await response.json().catch(() => null)) as Partial<ApiError> | null
  throw new ApiFailure(
    response.status,
    body?.error || `Der Server meldet einen Fehler (${response.status}).`,
  )
}

export async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init)
  try {
    return (await response.json()) as T
  } catch {
    throw new ApiFailure(0, 'Die Antwort des Servers war unvollständig.')
  }
}

export const withBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const id = encodeURIComponent

export const api = {
  session: () => json<SessionView>('/session'),
  legal: () => json<LegalView>('/legal'),
  login: (name: string, password: string) =>
    json<SessionView>('/login', withBody('POST', { name, password })),
  logout: () => json<SessionView>('/logout', { method: 'POST' }),
  notebooks: () => json<NotebookView[]>('/notebooks'),
  notebook: (notebookId: string) => json<NotebookView>(`/notebooks/${id(notebookId)}`),
  createNotebook: (name: string) => json<NotebookView>('/notebooks', withBody('POST', { name })),
  renameNotebook: (notebookId: string, name: string) =>
    json<NotebookView>(`/notebooks/${id(notebookId)}`, withBody('PATCH', { name })),
  /** Liefert die übrigen Notebooks. */
  deleteNotebook: (notebookId: string) =>
    json<NotebookView[]>(`/notebooks/${id(notebookId)}`, { method: 'DELETE' }),
  upload(notebookId: string, file: File, sourceId?: string) {
    const form = new FormData()
    // Felder vor der Datei, damit ein streamender Server die Quelle schon kennt.
    if (sourceId) form.append('sourceId', sourceId)
    form.append('file', file)
    return json<NotebookView>(`/notebooks/${id(notebookId)}/sources`, {
      method: 'POST',
      body: form,
    })
  },
  retry: (versionId: string) =>
    json<NotebookView>(`/versions/${id(versionId)}/retry`, { method: 'POST' }),
  select: (versionId: string, selected: boolean) =>
    json<NotebookView>(`/versions/${id(versionId)}`, withBody('PATCH', { selected })),
  deleteSource: (sourceId: string) =>
    json<NotebookView>(`/sources/${id(sourceId)}`, { method: 'DELETE' }),
  decideSuggestion: (sourceId: string, accept: boolean) =>
    json<NotebookView>(`/sources/${id(sourceId)}/suggestion`, withBody('POST', { accept })),
  text: (textId: string, signal: AbortSignal) =>
    json<DocumentTextView>(`/texts/${id(textId)}`, { signal }),
  chats: (notebookId: string) => json<ChatView[]>(`/notebooks/${id(notebookId)}/chats`),
  /** Liefert den unbenutzten Chat, falls es noch einen gibt. */
  createChat: (notebookId: string) =>
    json<ChatView>(`/notebooks/${id(notebookId)}/chats`, { method: 'POST' }),
  renameChat: (chatId: string, name: string) =>
    json<ChatView>(`/chats/${id(chatId)}`, withBody('PATCH', { name })),
  /** Liefert die übrigen Chats, mindestens einen. */
  deleteChat: (chatId: string) => json<ChatView[]>(`/chats/${id(chatId)}`, { method: 'DELETE' }),
  answers: (chatId: string) => json<AnswerView[]>(`/chats/${id(chatId)}/answers`),
  knowledge: (notebookId: string) => json<KnowledgeView>(`/notebooks/${id(notebookId)}/knowledge`),
  diff: (versionId: string, signal: AbortSignal) =>
    json<KnowledgeDiffView>(`/versions/${id(versionId)}/diff`, { signal }),
  /** Der Vertrag legt die Antwort nicht fest, deshalb wird sie nicht gelesen. */
  retryKnowledge: async (versionId: string): Promise<void> => {
    await send(`/versions/${id(versionId)}/knowledge/retry`, { method: 'POST' })
  },
  decide: (notebookId: string, request: DecisionRequest) =>
    json<KnowledgeView>(`/notebooks/${id(notebookId)}/decisions`, withBody('POST', request)),
  confirmDecision: (decisionId: string, knownRelationIds: string[]) =>
    json<KnowledgeView>(
      `/decisions/${id(decisionId)}/confirm`,
      withBody('POST', { knownRelationIds }),
    ),
  revokeDecision: (decisionId: string) =>
    json<KnowledgeView>(`/decisions/${id(decisionId)}`, { method: 'DELETE' }),
  originalUrl: (versionId: string) => `/api/versions/${id(versionId)}/original`,

  /** Wirft `ApiFailure`, wenn der Strom ohne `final` endet. */
  async ask(
    chatId: string,
    question: string,
    onEvent: (event: AnswerStreamEvent) => void,
  ): Promise<void> {
    const response = await send(`/chats/${id(chatId)}/questions`, withBody('POST', { question }))
    const broken = () =>
      new ApiFailure(0, 'Die Verbindung ist abgebrochen, bevor die Antwort fertig war.')
    if (!response.body) throw broken()
    const reader = response.body.getReader()
    const parser = new SseParser()
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw broken()
      })
      if (done) throw broken()
      for (const message of parser.push(value)) {
        let event: AnswerStreamEvent
        try {
          event = JSON.parse(message.data) as AnswerStreamEvent
        } catch {
          throw broken()
        }
        onEvent(event)
        if (event.type === 'final') {
          void reader.cancel().catch(() => {})
          return
        }
      }
    }
  },
}
