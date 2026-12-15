/** Kleiner Fallsatz und falsches Modell für die Tests. */
import type { Split } from '../../evals/load.ts'
import { familySchema } from '../../evals/schema.ts'
import type { AnswerEvent } from '../../src/answer/model.ts'
import type { AnswerMeta, AnswerRow, RunOptions, Segment } from './format.ts'
import { inputHash } from './format.ts'
import type { ModelFactory } from './runner.ts'

export const PRICE_OLD = 'Der Monitor kostet 54 Euro.'
export const PRICE_NEW = 'Der Monitor kostet 62 Euro.'

export function testSplit(): Split {
  const family = familySchema.parse({
    family: 'test',
    description: 'Testfälle',
    documents: [
      { path: 'test/alt.md', title: 'Beschluss alt', date: null },
      { path: 'test/neu.txt', title: 'Beschluss neu', date: null },
      { path: 'test/urlaub.md', title: 'Urlaubsordnung', date: null },
    ],
    cases: [
      {
        id: 'preis',
        category: 'widerspruch',
        question: 'Was kostet der Monitor?',
        expected: { status: 'widerspruch', answer: '54 oder 62 Euro.', facts: [['54'], ['62']] },
        evidence: [
          { id: 'alt', document: 'test/alt.md', quote: PRICE_OLD },
          { id: 'neu', document: 'test/neu.txt', quote: PRICE_NEW },
        ],
        note: 'Test',
      },
      {
        id: 'preis-alt',
        category: 'scheinwiderspruch',
        question: 'Was kostet der Monitor laut altem Beschluss?',
        deselected: ['test/neu.txt'],
        expected: { status: 'beantwortet', answer: '54 Euro.', facts: [['54 Euro']] },
        evidence: [{ id: 'alt', document: 'test/alt.md', quote: PRICE_OLD }],
        note: 'Test',
      },
      {
        id: 'kantine',
        category: 'nicht-beantwortbar',
        question: 'Wann öffnet die Kantine?',
        expected: { status: 'keine-antwort', answer: 'Das steht nicht da.', forbidden: ['Uhr'] },
        note: 'Test',
      },
    ],
  })
  return {
    families: [family],
    documents: new Map([
      ['test/alt.md', `# Preise\n\n${PRICE_OLD}\n`],
      ['test/neu.txt', `${PRICE_NEW}\n`],
      ['test/urlaub.md', '# Urlaub\n\nEs gibt 28 Tage Urlaub.\n'],
    ]),
    errors: [],
  }
}

export function testMeta(split: Split, options: RunOptions): AnswerMeta {
  return {
    type: 'meta',
    model: 'test',
    embedder: 'fake',
    promptHash: 'p',
    inputHash: inputHash(split),
    topK: 10,
    gitSha: 'sha',
    startedAt: '2026-12-15T00:00:00.000Z',
    options,
  }
}

export function testRow(
  row: Partial<AnswerRow> & Pick<AnswerRow, 'caseId' | 'variant'>,
): AnswerRow {
  return {
    type: 'antwort',
    category: 'widerspruch',
    run: 1,
    segments: [],
    passages: [],
    searchStatus: null,
    stop: 'fertig',
    error: null,
    searchMs: 10,
    firstTextMs: 1000,
    totalMs: 2000,
    inputTokens: 100,
    outputTokens: 10,
    ...row,
  }
}

/** Segment mit einem gültigen Zitat auf den ersten Treffer im Dokument, ohne `quoted` ohne Zitat. */
export function testSegment(split: Split, text: string, document = '', quoted = ''): Segment {
  if (quoted === '') return { text, citations: [] }
  const start = split.documents.get(document)?.indexOf(quoted) ?? -1
  return {
    text,
    citations: [{ document, start, end: start + quoted.length, quoted, valid: true }],
  }
}

/** Spielt je Aufruf `events` ab und meldet 100 und 10 Tokens. */
export function fakeModel(
  events: (call: number, request: { passages: { text: string }[] }) => AnswerEvent[],
): { create: ModelFactory; calls: () => number } {
  let calls = 0
  return {
    calls: () => calls,
    create: (recordUsage) => ({
      name: 'test',
      async *answer(request) {
        yield* events(calls++, request)
        recordUsage({
          purpose: 'antwort',
          provider: 'test',
          model: 'test',
          inputTokens: 100,
          outputTokens: 10,
        })
      },
    }),
  }
}
