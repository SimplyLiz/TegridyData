import type { AnswerRequest, ConflictSide } from '../../src/answer/model.ts'
import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
import { KNOWLEDGE_VERSION } from '../../src/claims/queue.ts'
import { hashOf } from './format.ts'

/** Zugang wie in `experiments/quotes/run.ts`. */
export function lisaPc() {
  const apiKey = process.env.LISAPC_API_KEY
  if (!apiKey) throw new Error('LISAPC_API_KEY fehlt')
  return {
    apiKey,
    baseUrl: process.env.LISAPC_URL || 'https://lisa-linux.local:8080/v1',
    model: process.env.LISAPC_MODEL || 'qwen4-35b-a3b',
  }
}

/** Vor einem langen Lauf: Ein falscher Hostname fiele sonst erst nach vielen Anfragen auf. */
export async function requireReachable(
  { baseUrl, apiKey, model }: ReturnType<typeof lisaPc>,
  signal: AbortSignal,
  doFetch = fetch,
): Promise<void> {
  let problem: unknown
  try {
    const response = await doFetch(`${baseUrl}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
    if (response.ok) return
    problem = new Error(`HTTP ${response.status}`)
  } catch (error) {
    signal.throwIfAborted()
    problem = error
  }
  throw new Error(`${model} unter ${baseUrl} nicht erreichbar, LISAPC_URL prüfen`, {
    cause: problem,
  })
}

const EXAMPLE: AnswerRequest = {
  question: 'Frage',
  history: [],
  passages: [{ title: 'Titel', headings: ['Abschnitt'], text: 'Text' }],
}

/** Hash der ganzen Anfrage an einem festen Beispiel: Systemprompt, Aufbau der Passagen, Parameter. */
export const answerPromptHash = async (model: string) => hashOf(await requestBody(model, EXAMPLE))

/** Wovon C und D zusätzlich abhängen: Erschließen, Abgleichen und der Wortlaut der Hinweise. */
export async function knowledgeHash(model: string): Promise<string> {
  const side = (state: ConflictSide['state']): ConflictSide => ({
    passages: [0],
    quoted: 'Text',
    state,
  })
  const body = await requestBody(model, {
    ...EXAMPLE,
    conflicts: {
      passages: EXAMPLE.passages,
      notes: [
        {
          status: 'offen',
          sides: [side('umstritten'), side('umstritten')],
          hasPriority: false,
          evidence: [],
        },
        {
          status: 'aufgelöst',
          sides: [side('kein Widerspruch bekannt'), side('teilweise überholt')],
          hasPriority: true,
          evidence: [1],
        },
        {
          status: 'entschieden',
          sides: [side('kein Widerspruch bekannt'), side('kein Widerspruch bekannt')],
          hasPriority: false,
          evidence: [],
        },
      ],
    },
  })
  return hashOf([KNOWLEDGE_VERSION, body])
}

/** Der Text, den das Antwortmodell zu dieser Anfrage an den Server schickt. */
export async function requestBody(model: string, request: AnswerRequest): Promise<string> {
  let body: unknown
  const probe = openAiCompatibleModel({
    baseUrl: 'http://ungenutzt',
    apiKey: '',
    model,
    fetch: async (_, init) => {
      body = init?.body
      return new Response('')
    },
  })
  for await (const _ of probe.answer(request, new AbortController().signal));
  if (typeof body !== 'string') throw new Error('Die Anfrage ist kein Text')
  return body
}
