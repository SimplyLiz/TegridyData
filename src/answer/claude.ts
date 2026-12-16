/** Claude als Antwortmodell. Prompt und Zitat-Tags sind dieselben wie beim Entwicklungsmodell. */
import { type ClaudeOptions, streamClaude } from '../model/claude.ts'
import { NO_TOKENS } from '../model/structured.ts'
import { type AnswerEvent, type AnswerModel, allPassages } from './model.ts'
import {
  answerMessages,
  MAX_TOKENS,
  type PromptMessage,
  REWRITE_MAX_CHARS,
  REWRITE_MAX_TOKENS,
  rewriteMessages,
} from './openai-compatible.ts'
import { type QuoteMatch, QuoteTagParser } from './quote-tags.ts'

export interface ClaudeAnswerOptions extends ClaudeOptions {
  /** Für die Messung: wie jedes Zitat gefunden wurde. */
  onQuotes?: (matches: QuoteMatch[]) => void
}

/** Die Anweisung ist bei Claude ein eigenes Feld. */
function split(prompt: PromptMessage[]) {
  const system = prompt.filter((m) => m.role === 'system').map((m) => m.content)
  const messages = prompt.flatMap(({ role, content }) =>
    // Leere Nachrichten lehnt die API ab. Eine Antwort ist leer, wenn sie sofort abbrach.
    role === 'system' ? [] : [{ role, content: content.trim() === '' ? '(leer)' : content }],
  )
  return { system: system.join('\n\n'), messages }
}

export function claudeAnswerModel(options: ClaudeAnswerOptions): AnswerModel {
  return {
    name: options.model,
    async searchQuestion(question, history, signal) {
      const stream = streamClaude(
        options,
        {
          purpose: 'suche',
          ...split(rewriteMessages(question, history)),
          maxTokens: REWRITE_MAX_TOKENS,
        },
        signal,
      )
      let text = ''
      let next = await stream.next()
      for (; !next.done; next = await stream.next()) text += next.value
      text = text.trim()
      if (next.value.stopReason !== 'end_turn' || text === '' || text.length > REWRITE_MAX_CHARS) {
        throw new Error(`${options.model}: keine brauchbare Suchfrage`)
      }
      return text
    },
    async *answer(request, signal): AsyncGenerator<AnswerEvent> {
      const stream = streamClaude(
        options,
        { purpose: 'antwort', ...split(answerMessages(request)), maxTokens: MAX_TOKENS },
        signal,
      )
      const parser = new QuoteTagParser(allPassages(request))
      try {
        let next = await stream.next()
        for (; !next.done; next = await stream.next()) yield* parser.push(next.value)
        yield* parser.end()
        options.onQuotes?.(parser.matches)
        const { stopReason } = next.value
        if (stopReason === 'end_turn') yield { type: 'stop', reason: 'fertig' }
        else if (stopReason === 'refusal') yield { type: 'stop', reason: 'abgelehnt' }
        else if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded') {
          yield { type: 'stop', reason: 'abgeschnitten' }
        }
      } finally {
        // Hört der Aufrufer früher auf, endet auch die Anfrage und wird verbucht.
        await stream.return({ stopReason: null, usage: NO_TOKENS })
      }
    },
  }
}
