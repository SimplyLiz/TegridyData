import type { AnswerModel } from './model.ts'

const SHOWN = 3

/** Kein Sprachmodell: gibt die besten Passagen wörtlich mit Zitat aus und formuliert nichts. */
export const passagesOnlyModel: AnswerModel = {
  name: 'fundstellen',
  async *answer({ passages }) {
    for (const [i, { text }] of passages.slice(0, SHOWN).entries()) {
      yield { type: 'text', text }
      yield { type: 'citation', passage: i, start: 0, end: text.length, quoted: text }
      yield { type: 'segment_end' }
    }
    yield { type: 'stop', reason: 'fertig' }
  },
}
