/** Falsches Modell für Tests: prüft die vorgegebene Ausgabe wie ein echtes gegen das Schema. */
import type { TokenCounts } from '../shared/admin.ts'
import { NO_TOKENS, type StructuredModel, type StructuredRequest } from './structured.ts'

export const FAKE_USAGE: TokenCounts = { ...NO_TOKENS, calls: 1, inputTokens: 10, outputTokens: 5 }

export function fakeStructuredModel(
  reply: (request: StructuredRequest<unknown>, signal: AbortSignal) => unknown,
): StructuredModel & { requests: StructuredRequest<unknown>[] } {
  const requests: StructuredRequest<unknown>[] = []
  return {
    name: 'attrappe',
    requests,
    async generate(request, signal) {
      requests.push(request)
      return { value: request.schema.parse(reply(request, signal)), usage: FAKE_USAGE }
    },
  }
}
