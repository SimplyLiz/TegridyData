import { describe, expect, it } from 'vitest'
import type { ExtractedClaim } from '../claims/extract.ts'
import { scriptedModel, setup } from '../server/test-setup.ts'
import type { AnswerView } from '../shared/api.ts'
import type { Evidence, NewRelation, OpenPassage } from '../store/claims.ts'
import type { AnswerEvent } from './model.ts'

const USAGE = { inputTokens: 0, outputTokens: 0, durationMs: 0 }
const OLD = 'Der Preis für Basis beträgt 54 Euro.'
const NEW = 'Der Tarif kostet künftig 62 Euro.'
const CLEAR = 'Statt 54 Euro gelten 62 Euro.'
/** Mehr Treffer als `TOP_K`, alles andere findet die Suche dann nicht. */
const FILLER = Array.from({ length: 10 }, (_, i) => `# Preis Basis ${i}\n\nPreis Basis.`)
const ONLY_OLD = [`# Preis Basis\n\n${OLD}`, ...FILLER].join('\n\n')

const contradicts = (a: string, b: string): NewRelation => ({
  kind: 'widerspricht',
  a,
  b,
  question: 'Welcher Preis gilt?',
  evidence: [],
})
const supersedes = (a: string, b: string, evidence: Evidence): NewRelation => ({
  kind: 'löst ab',
  extent: 'ganz',
  a,
  b,
  question: null,
  evidence: [evidence],
})

/** Zitiert die Passage mit dieser Stelle, ob gefunden oder wegen eines Konflikts dabei. */
function open({ knowledge = true, quote = OLD } = {}) {
  const script: AnswerEvent[] = []
  const model = scriptedModel(script)
  const answering: typeof model = {
    ...model,
    async *answer(request, signal) {
      const all = [...request.passages, ...(request.conflicts?.passages ?? [])]
      const passage = all.findIndex((p) => p.text.includes(quote))
      const start = all[passage]?.text.indexOf(quote) ?? -1
      script.splice(
        0,
        script.length,
        { type: 'text', text: 'Antwort.' },
        { type: 'citation', passage, start, end: start + quote.length, quoted: quote },
        { type: 'segment_end' },
        { type: 'stop', reason: 'fertig' },
      )
      yield* model.answer(request, signal)
    },
  }
  const t = setup({ model: answering, knowledge })
  const { claims } = t.store

  /** Erschließt die Stelle als einzige Aussage. `relations: null` lässt den Abgleich offen. */
  function learn(
    versionId: string,
    quoted: string,
    relations: ((id: string, at: Evidence) => NewRelation[]) | null = () => [],
    prompt = 'p1',
  ): string {
    const text = t.store.textOfVersion(versionId)
    if (!text) throw new Error('Kein Text')
    const run = claims.startRun(text.id, { model: 'm', prompt })
    if (!run) throw new Error('Kein Lauf')
    claims.beginStep(run.id, 'erschliessen')
    const start = text.text.indexOf(quoted)
    const end = start + quoted.length
    const holds = (p: OpenPassage) => p.start <= start && end <= p.end
    for (const passage of claims.openPassages(run.id)) {
      const claim: ExtractedClaim = {
        subject: 'Basis',
        attribute: 'Preis',
        value: quoted,
        unit: null,
        basis: null,
        negated: false,
        modality: 'gilt',
        scope: null,
        period: null,
        supported: 'ja',
        start,
        end,
      }
      claims.saveClaims(run.id, passage, {
        claims: holds(passage) ? [claim] : [],
        rejected: 0,
        usage: USAGE,
      })
    }
    claims.beginStep(run.id, 'abgleichen')
    const id = claims.claimsOfRun(run.id)[0]?.id as string
    if (relations) {
      const at = { documentTextId: text.id, start, end }
      claims.saveReconciliation(run.id, id, { relations: relations(id, at), usage: USAGE })
      claims.finishRun(run.id)
    }
    return id
  }
  async function add(
    name: string,
    text: string,
    quoted: string,
    relations?: Parameters<typeof learn>[2],
  ) {
    const versionId = await t.importText(`${name}.txt`, text)
    return { versionId, id: learn(versionId, quoted, relations) }
  }
  /** Zwei Beschlüsse, die sich widersprechen. Die Suche findet nur den ersten. */
  async function conflict() {
    const a = await add('Alt', ONLY_OLD, OLD)
    const b = await add('Neu', NEW, NEW, (id) => [contradicts(id, a.id)])
    return { a, b }
  }
  const clarify = (a: string, b: string) =>
    add('Klarstellung', CLEAR, CLEAR, (_, at) => [supersedes(b, a, at)])
  async function ask(question = 'Preis Basis'): Promise<AnswerView> {
    let final: AnswerView | undefined
    await t.answers.ask(t.chat, question, new AbortController().signal, async (event) => {
      if (event.type === 'final') final = event.answer
    })
    if (final?.status !== 'fertig') throw new Error(`Nicht fertig: ${final?.error}`)
    return final
  }
  const list = () => t.answers.list(t.chat)
  const select = (versionId: string, selected: boolean) => {
    const version = t.store.version(versionId)
    if (!version) throw new Error('Fassung fehlt')
    t.store.setSelected(version, selected)
  }
  return {
    ...t,
    claims,
    requests: model.requests,
    learn,
    add,
    conflict,
    clarify,
    ask,
    list,
    select,
  }
}

describe('Konflikte einer Antwort', () => {
  it('nennt den offenen Konflikt der zitierten Stelle mit beiden Seiten', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    const final = await t.ask()
    expect(final.knowledge).toMatchObject({
      outdated: 'nein',
      conflicts: [
        {
          status: 'offen',
          preferredId: null,
          question: 'Welcher Preis gilt?',
          evidence: [],
          claims: [
            { id: a.id, state: 'umstritten', active: true, place: { title: 'Alt', quoted: OLD } },
            { id: b.id, state: 'umstritten', active: true, place: { title: 'Neu', quoted: NEW } },
          ],
        },
      ],
    })
    expect(t.list()).toEqual([final])
    const trace = t.claims.answerTraces({ chatId: t.chat.id }).get(final.id)
    expect(trace?.found).toHaveLength(t.requests[0]?.passages.length ?? 0)
    expect(trace?.cited).toMatchObject([{ claimId: a.id, state: 'umstritten' }])
  })

  it('nennt auch Konflikte von Stellen, die nur gefunden sind', async () => {
    const t = open({ quote: 'Preis Basis.' })
    await t.conflict()
    const final = await t.ask()
    expect(final.knowledge?.conflicts).toHaveLength(1)
    // Keine zitierte Aussage, also kann sich auch keine ändern.
    expect(t.claims.answerTraces({ chatId: t.chat.id }).get(final.id)?.cited).toEqual([])
  })

  it('zeigt den heutigen Zustand, wenn eine Klärung kommt, abgewählt und wieder gewählt wird', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    await t.ask()
    const c = await t.clarify(a.id, b.id)
    const resolved = {
      outdated: 'beleg',
      conflicts: [
        { status: 'aufgelöst', preferredId: b.id, evidence: [{ title: 'Klarstellung' }] },
      ],
    }
    expect(t.list()[0]?.knowledge).toMatchObject(resolved)

    t.select(c.versionId, false)
    const reopened = { outdated: 'bestand', conflicts: [{ status: 'offen', preferredId: null }] }
    expect(t.list()[0]?.knowledge).toMatchObject(reopened)

    t.select(c.versionId, true)
    expect(t.list()[0]?.knowledge).toMatchObject(resolved)

    t.store.deleteSource(t.store.version(c.versionId)?.sourceId as string)
    expect(t.list()[0]?.knowledge).toMatchObject(reopened)
  })

  it('meldet den umgekehrten Weg: geklärt geantwortet, Klärung danach abgewählt', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    const c = await t.clarify(a.id, b.id)
    expect((await t.ask()).knowledge?.outdated).toBe('nein')
    t.select(c.versionId, false)
    expect(t.list()[0]?.knowledge).toMatchObject({
      outdated: 'beleg',
      conflicts: [{ status: 'offen' }],
    })
  })
})

describe('überholt', () => {
  it('ein Dokument ohne Bezug ändert nur den Bestand', async () => {
    const t = open()
    await t.conflict()
    await t.ask()
    await t.add('Kantine', 'Suppe gibt es dienstags.', 'Suppe gibt es dienstags.')
    expect(t.list()[0]?.knowledge).toMatchObject({
      outdated: 'bestand',
      conflicts: [{ status: 'offen' }],
    })
  })

  it('zitiertes Dokument abgewählt oder gelöscht', async () => {
    const t = open()
    const { a } = await t.conflict()
    await t.ask()
    t.select(a.versionId, false)
    expect(t.list()[0]?.knowledge).toEqual({ outdated: 'beleg', conflicts: [] })
    t.select(a.versionId, true)
    expect(t.list()[0]?.knowledge).toMatchObject({ outdated: 'bestand', conflicts: [{}] })
    t.store.deleteSource(t.store.version(a.versionId)?.sourceId as string)
    expect(t.list()[0]?.knowledge).toEqual({ outdated: 'beleg', conflicts: [] })
  })

  it('ein Abgleich ohne Fund ist keine Warnung, ein Widerspruch schon', async () => {
    const t = open()
    const versionId = await t.importText('Alt.txt', ONLY_OLD)
    await t.ask() // noch gar nicht erschlossen
    const id = t.learn(versionId, OLD, null)
    await t.ask() // erschlossen, nicht abgeglichen
    expect(t.list()[1]?.knowledge).toEqual({ outdated: 'nein', conflicts: [] })
    t.learn(versionId, OLD)
    expect(t.list().map((a) => a.knowledge?.outdated)).toEqual(['bestand', 'bestand'])
    await t.add('Neu', NEW, NEW, (b) => [contradicts(b, id)])
    expect(t.list().map((a) => a.knowledge?.outdated)).toEqual(['beleg', 'beleg'])
  })

  it('ein neuer Lauf mit denselben Zuständen ist keine Warnung', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    await t.ask()
    const again = t.learn(a.versionId, OLD, (id) => [contradicts(b.id, id)], 'p2')
    expect(again).not.toBe(a.id)
    expect(t.list()[0]?.knowledge).toMatchObject({
      outdated: 'bestand',
      conflicts: [{ claims: [{ id: b.id }, { id: again }] }],
    })
    t.learn(a.versionId, OLD, () => [], 'p3')
    expect(t.list()[0]?.knowledge).toEqual({ outdated: 'beleg', conflicts: [] })
  })

  it('Antworten ohne Spur laden und zeigen den heutigen Zustand', async () => {
    const t = open()
    const { a } = await t.conflict()
    const documentTextId = t.store.textOfVersion(a.versionId)?.id as string
    const start = ONLY_OLD.indexOf(OLD)
    const answer = t.store.createAnswer(t.chat.id, {
      question: 'Früher?',
      searchStatus: 'ok',
      model: 'test',
      revision: 1,
      versionIds: [a.versionId],
    })
    expect(t.list()[0]?.knowledge).toBeUndefined() // läuft noch
    const place = { title: 'Alt', kind: 'txt', documentTextId, start, page: null } as const
    const citation = { id: 'z', ...place, end: start + OLD.length, quoted: OLD }
    const segments = [{ text: 'A', citations: [citation], invalidCitation: false }]
    t.store.finishAnswer(answer.id, segments, null)
    expect(t.list()[0]).toMatchObject({
      question: 'Früher?',
      knowledge: { outdated: 'beleg', conflicts: [{ status: 'offen' }] },
    })
  })
})

describe('ohne Modell zum Erschließen', () => {
  it('fehlt der Zusatz, statt „kein Konflikt“ nahezulegen', async () => {
    const t = open({ knowledge: false })
    await t.importText('Alt.txt', ONLY_OLD)
    expect(await t.ask()).not.toHaveProperty('knowledge')
    expect(t.list()[0]).not.toHaveProperty('knowledge')
  })

  it('bleibt sichtbar, was aus früheren Läufen bekannt ist', async () => {
    const t = open({ knowledge: false })
    await t.conflict()
    expect((await t.ask()).knowledge?.conflicts).toHaveLength(1)
  })
})

describe('Anfrage an das Modell', () => {
  const titles = (passages: { title: string }[] | undefined) => passages?.map((p) => p.title)

  it('bleibt ohne Konflikt unverändert, auch mit erschlossenem Wissen', async () => {
    const plain = open()
    await plain.importText('Alt.txt', ONLY_OLD)
    await plain.ask()
    const t = open()
    const a = await t.add('Alt', ONLY_OLD, OLD)
    await t.ask()
    expect(t.requests).toStrictEqual(plain.requests)
    expect(Object.keys(t.requests[0] ?? {})).toEqual(['question', 'history', 'passages'])

    // „zu klären“ ist nur ein Hinweis und ändert den Prompt auch nicht.
    await t.add('Neu', NEW, NEW, (id) => [
      { ...contradicts(id, a.id), kind: 'unklar' } as NewRelation,
    ])
    const final = await t.ask()
    expect(final.knowledge?.conflicts).toMatchObject([{ status: 'zu klären' }])
    expect(t.requests[1]).not.toHaveProperty('conflicts')
  })

  it('bekommt die Gegenstelle, die die Suche nicht fand, und darf sie zitieren', async () => {
    const t = open({ quote: NEW })
    await t.conflict()
    const final = await t.ask()
    const [request] = t.requests
    expect(new Set(titles(request?.passages))).toEqual(new Set(['Alt']))
    expect(titles(request?.conflicts?.passages)).toEqual(['Neu'])
    const at = request?.passages.findIndex((p) => p.text.includes(OLD))
    expect(request?.conflicts?.notes).toEqual([
      {
        status: 'offen',
        hasPriority: false,
        evidence: [],
        sides: [
          { passages: [at], quoted: OLD, state: 'umstritten' },
          { passages: [request?.passages.length], quoted: NEW, state: 'umstritten' },
        ],
      },
    ])
    expect(final.segments[0]).toMatchObject({
      invalidCitation: false,
      citations: [{ title: 'Neu', quoted: NEW }],
    })
  })

  it('bekommt bei einer Auflösung auch die Belegstelle, Vorrang steht vorn', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    const c = await t.clarify(a.id, b.id)
    await t.ask()
    expect(titles(t.requests[0]?.conflicts?.passages)).toEqual(['Neu', 'Klarstellung'])
    expect(t.requests[0]?.conflicts?.notes).toMatchObject([
      {
        status: 'aufgelöst',
        hasPriority: true,
        evidence: [(t.requests[0]?.passages.length ?? 0) + 1],
        sides: [{ quoted: NEW }, { quoted: OLD, state: 'überholt' }],
      },
    ])
    // Abgewählt kommt sie nicht mehr in den Kontext.
    t.select(c.versionId, false)
    await t.ask()
    expect(titles(t.requests[1]?.conflicts?.passages)).toEqual(['Neu'])
    expect(t.requests[1]?.conflicts?.notes).toMatchObject([{ status: 'offen' }])
  })

  it('erfährt die Entscheidung des Nutzers', async () => {
    const t = open()
    const { a, b } = await t.conflict()
    const claimIds = [a.id, b.id] as const
    t.claims.createDecision(t.notebookId, {
      kind: 'verworfen',
      claimIds,
      reason: null,
      knownRelationIds: [],
    })
    const final = await t.ask()
    expect(final.knowledge?.conflicts).toMatchObject([{ status: 'entschieden' }])
    expect(t.requests[0]?.conflicts?.notes).toMatchObject([
      { status: 'entschieden', hasPriority: false },
    ])
  })
})
