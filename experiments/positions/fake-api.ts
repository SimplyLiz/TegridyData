import type {
  ContentBlockParam,
  DocumentBlockParam,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/messages'
import type { Unit } from './analyze.ts'

export type FakeMode = Unit | 'umgeformt' | 'ohne-zitat' | 'abgeschnitten'

function lengthIn(unit: Unit, text: string): number {
  if (unit === 'utf16') return text.length
  return unit === 'codepoint' ? Array.from(text).length : Buffer.byteLength(text)
}

/**
 * Ersetzt `fetch` im SDK. Zitiert die letzten 40 Zeichen des Dokuments und zählt
 * in der gewünschten Einheit. Sagt nichts darüber, wie die echte API zählt.
 */
export function fakeFetch(mode: FakeMode): typeof fetch {
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as MessageCreateParamsNonStreaming
    const content = body.messages[0]?.content
    const blocks: ContentBlockParam[] = typeof content === 'object' ? content : []
    const doc = blocks.find((b): b is DocumentBlockParam => b.type === 'document')
    if (doc?.source.type !== 'text' || !doc.citations?.enabled) {
      return Response.json(
        {
          type: 'error',
          error: { type: 'invalid_request_error', message: 'Klartext mit Citations erwartet' },
        },
        { status: 400 },
      )
    }
    const text = doc.source.data
    const unit = mode === 'codepoint' || mode === 'utf8' ? mode : 'utf16'
    const at = Array.from(text).slice(0, -40).join('').length
    const quote = text.slice(at)
    const start = lengthIn(unit, text.slice(0, at))
    const citation = {
      type: 'char_location',
      cited_text: mode === 'umgeformt' ? quote.normalize('NFC').replace(/\s+/g, ' ') : quote,
      document_index: 0,
      document_title: doc.title ?? null,
      file_id: null,
      start_char_index: start,
      end_char_index: start + lengthIn(unit, quote),
    }
    return Response.json({
      id: 'msg_trocken',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [
        {
          type: 'text',
          text: 'Trockenlauf.',
          citations: mode === 'ohne-zitat' ? null : [citation],
        },
      ],
      stop_reason: mode === 'abgeschnitten' ? 'max_tokens' : 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    })
  }
}
