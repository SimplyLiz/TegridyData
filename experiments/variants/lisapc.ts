import { openAiCompatibleModel } from '../../src/answer/openai-compatible.ts'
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

/** Hash der ganzen Anfrage an einem festen Beispiel: Systemprompt, Aufbau der Passagen, Parameter. */
export async function answerPromptHash(model: string): Promise<string> {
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
  const request = {
    question: 'Frage',
    history: [],
    passages: [{ title: 'Titel', headings: ['Abschnitt'], text: 'Text' }],
  }
  for await (const _ of probe.answer(request, new AbortController().signal));
  if (typeof body !== 'string') throw new Error('Die Anfrage ist kein Text')
  return hashOf(body)
}
