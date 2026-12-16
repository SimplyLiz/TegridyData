/** Claude hinter `StructuredModel`, für Erschließen und Abgleich. */

import type Anthropic from '@anthropic-ai/sdk'
import { transformJSONSchema } from '@anthropic-ai/sdk/lib/transform-json-schema'
import type * as z from 'zod'
import { BudgetError } from '../admin/budget.ts'
import type { TokenCounts } from '../shared/admin.ts'
import { type ClaudeEnd, ClaudeError, type ClaudeOptions, streamClaude } from './claude.ts'
import {
  ATTEMPTS,
  addTokens,
  checkOutput,
  correction,
  jsonSchemaOf,
  MAX_TOKENS,
  NO_TOKENS,
  type StructuredModel,
  StructuredModelError,
  type StructuredRequest,
} from './structured.ts'

type JsonSchema = {
  enum?: unknown[]
  anyOf?: JsonSchema[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
}

/** Claude garantiert bei `enum` die Groß- und Kleinschreibung nicht. Nur die wird hier berichtigt. */
function fixCase(value: unknown, schema: JsonSchema): unknown {
  if (typeof value === 'string') {
    const options = [schema, ...(schema.anyOf ?? [])].flatMap((s) => s.enum ?? [])
    if (options.includes(value)) return value
    const same = options.filter(
      (option) => typeof option === 'string' && option.toLowerCase() === value.toLowerCase(),
    )
    return same.length === 1 ? same[0] : value
  }
  const { items, properties } = schema
  if (Array.isArray(value)) return items ? value.map((entry) => fixCase(entry, items)) : value
  if (value === null || typeof value !== 'object' || !properties) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      const inner = properties[key]
      return [key, inner ? fixCase(entry, inner) : entry]
    }),
  )
}

function withFixedCase(content: string, schema: JsonSchema): string {
  try {
    return JSON.stringify(fixCase(JSON.parse(content), schema))
  } catch {
    return content
  }
}

export function claudeStructuredModel(options: ClaudeOptions): StructuredModel {
  const { model } = options
  /**
   * Anweisung und Schema, die schon einmal hinausgingen. Erst ab dem zweiten Mal lohnt der Cache:
   * Schreiben kostet ein Viertel mehr, und die Gegenprüfung hat für jedes Paar ein eigenes Schema.
   */
  const seen = new Set<string>()

  async function complete(
    request: Pick<StructuredRequest<unknown>, 'purpose' | 'system' | 'think'>,
    messages: Anthropic.MessageParam[],
    schema: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ClaudeEnd & { content: string }> {
    const key = JSON.stringify([request.system, schema])
    const repeated = seen.has(key)
    seen.add(key)
    const stream = streamClaude(
      options,
      {
        purpose: request.purpose,
        system: [
          {
            type: 'text',
            text: request.system,
            ...(repeated && { cache_control: { type: 'ephemeral' } }),
          },
        ],
        messages,
        maxTokens: MAX_TOKENS,
        format: { type: 'json_schema', schema },
        ...(request.think && { think: true }),
      },
      signal,
    )
    let content = ''
    for (;;) {
      const next = await stream.next()
      if (next.done) return { ...next.value, content }
      content += next.value
    }
  }

  return {
    name: model,
    async generate<T>(
      { purpose, system, user, schema, think }: StructuredRequest<T>,
      signal: AbortSignal,
    ) {
      const own = jsonSchemaOf(schema as z.ZodType) as JsonSchema
      const sent = transformJSONSchema(own as never) as Record<string, unknown>
      const messages: Anthropic.MessageParam[] = [{ role: 'user', content: user }]
      let usage: TokenCounts = { ...NO_TOKENS }
      let problem = ''
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        let reply: Awaited<ReturnType<typeof complete>>
        try {
          reply = await complete(
            { purpose, system, ...(think && { think }) },
            messages,
            sent,
            signal,
          )
        } catch (cause) {
          if (cause instanceof ClaudeError) usage = addTokens(usage, cause.usage)
          if (signal.aborted) {
            throw new StructuredModelError('abgebrochen', `${model}: abgebrochen`, usage, { cause })
          }
          if (cause instanceof BudgetError) {
            throw new StructuredModelError('limit', `${model}: ${cause.message}`, usage, { cause })
          }
          const message = cause instanceof ClaudeError ? cause.message : `${model}: gescheitert`
          throw new StructuredModelError('anfrage', message, usage, { cause })
        }
        usage = addTokens(usage, reply.usage)
        const { stopReason } = reply
        if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded') {
          throw new StructuredModelError('abgeschnitten', `${model}: Ausgabe abgeschnitten`, usage)
        }
        if (stopReason === 'refusal') {
          throw new StructuredModelError('abgelehnt', `${model}: Ausgabe abgelehnt`, usage)
        }
        const checked = checkOutput(withFixedCase(reply.content, own), schema)
        if (checked.ok) return { value: checked.value, usage }
        problem = checked.problem
        messages.push(...correction(reply.content, checked.hint))
      }
      throw new StructuredModelError('form', `${model}: falsche Form (${problem})`, usage)
    },
  }
}
