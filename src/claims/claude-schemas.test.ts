/** Hält die Schemas der Wissensebene in den dokumentierten Grenzen der Claude-API. */
import { expect, test } from 'vitest'
import { type FakeReply, fakeClaude, testBudget } from '../model/claude-fixture.ts'
import { claudeStructuredModel } from '../model/claude-structured.ts'
import type { RelateClaim } from './candidates.ts'
import { extractClaims, findConditions } from './extract.ts'
import { recheckClaims } from './recheck.ts'
import { reconcileClaim } from './relate.ts'

// https://platform.claude.com/docs/en/build-with-claude/structured-outputs, gelesen am 2026-12-16
const KEYWORDS = new Set(
  'type properties required additionalProperties items anyOf enum const description title'.split(
    ' ',
  ),
)
const MAX_UNIONS = 16
const MAX_OPTIONAL = 24

interface Schema {
  [keyword: string]: unknown
  anyOf?: Schema[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
}

function all(schema: Schema): Schema[] {
  const { anyOf = [], items, properties = {} } = schema
  const inner = [...anyOf, ...(items ? [items] : []), ...Object.values(properties)]
  return [schema, ...inner.flatMap(all)]
}

test('alle Schemas passen in die Grenzen', async () => {
  const text = 'Der Preis beträgt 54 Euro.'
  const passage = { start: 0, end: text.length, headings: [] }
  const document = { title: 'Titel', text, date: null }
  const claim = (id: string, value: string): RelateClaim => ({
    id,
    documentTextId: id,
    passageStart: 0,
    start: 0,
    end: text.length,
    subject: 'Preis',
    attribute: 'Höhe',
    value,
    unit: 'Euro',
    basis: null,
    negated: false,
    modality: 'gilt',
    scope: null,
    period: null,
    supported: 'ungeprüft',
  })
  const refused: FakeReply = { text: ['{}'], stopReason: 'refusal' }
  const conflict = { candidate: 1, evidence: [], kind: 'widerspricht', question: null }
  const classified = { text: [JSON.stringify({ unrelated: [], results: [conflict] })] }
  const api = fakeClaude(refused, refused, refused, classified, refused)
  const model = claudeStructuredModel({
    model: 'claude-haiku-5-5',
    apiKey: () => 'k',
    budget: testBudget(),
    useCase: 'wissen',
    fetch: api.fetch,
  })
  const signal = new AbortController().signal
  const a = claim('a', '54')
  const documents = new Map(['a', 'b'].map((id) => [id, { ...document, passages: [passage] }]))
  await Promise.allSettled([findConditions(model, document, [passage], signal)])
  await Promise.allSettled([extractClaims(model, document, passage, [], signal)])
  await Promise.allSettled([recheckClaims(model, document, [passage], [a], signal)])
  const input = { claim: a, stock: [claim('b', '62')], documents, relations: [] }
  await Promise.allSettled([reconcileClaim(model, input, signal)])

  const schemas: Schema[] = api.bodies.map((body) => body.output_config.format.schema)
  expect(schemas.map((schema) => Object.keys(schema.properties ?? {})[0])).toEqual([
    'conditions',
    'claims',
    'results',
    'unrelated',
    'supported1',
  ])
  for (const schema of schemas) {
    const parts = all(schema)
    expect(parts.flatMap(Object.keys).filter((keyword) => !KEYWORDS.has(keyword))).toEqual([])
    for (const { anyOf, type, properties } of parts) {
      if (anyOf) expect([type, properties]).toEqual([undefined, undefined])
    }
    expect(parts.filter((part) => part.anyOf).length).toBeLessThanOrEqual(MAX_UNIONS)
    const optional = parts.map(
      (p) => Object.keys(p.properties ?? {}).length - (p.required ?? []).length,
    )
    expect(optional.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(MAX_OPTIONAL)
  }
})
