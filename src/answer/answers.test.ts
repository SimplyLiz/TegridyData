import { describe, expect, it, vi } from 'vitest'
import { fakeEmbedder, scriptedModel, setup } from '../server/test-setup.ts'
import type { AnswerStreamEvent, AnswerView } from '../shared/api.ts'
import type { AnswerEvent, AnswerModel } from './model.ts'

const TEXT = '# Urlaub\n\nEs gibt 30 Tage 👍 Urlaub.\n\n# Reise\n\nBahn fährt zweite Klasse.'
const text = (t: string): AnswerEvent => ({ type: 'text', text: t })
const end: AnswerEvent = { type: 'segment_end' }
const stop = (reason: 'fertig' | 'abgelehnt' | 'abgeschnitten'): AnswerEvent => ({
  type: 'stop',
  reason,
})
const cite = (start: number, stopAt: number, quoted: string, passage = 0): AnswerEvent => ({
  type: 'citation',
  passage,
  start,
  end: stopAt,
  quoted,
})

async function ask(
  t: ReturnType<typeof setup>,
  question = 'Urlaub Tage',
  signal: AbortSignal = new AbortController().signal,
  onEvent: (event: AnswerStreamEvent) => void = () => {},
): Promise<{ events: AnswerStreamEvent[]; final: AnswerView }> {
  const events: AnswerStreamEvent[] = []
  await t.answers.ask(t.notebookId, question, signal, async (event) => {
    events.push(event)
    onEvent(event)
  })
  const last = events.at(-1)
  if (last?.type !== 'final') throw new Error('Kein final am Ende')
  // Was beim Nutzer ankommt, steht genauso in der Datenbank.
  expect(t.store.answers(t.notebookId).at(-1)).toEqual(last.answer)
  return { events, final: last.answer }
}

describe('Ablauf', () => {
  it('liefert start, text, status, final mit geprüftem Zitat im Dokument', async () => {
    const model = scriptedModel([
      text('30 '),
      text('Tage.'),
      cite(10, 29, 'Es gibt 30 Tage 👍 '),
      end,
      text('Ohne Beleg.'),
      end,
      stop('fertig'),
    ])
    const t = setup({ model })
    await t.importText('Ordnung.txt', `Vorwort.\n\n${TEXT}`)
    const { events, final } = await ask(t)
    expect(events.map((e) => e.type)).toEqual(['start', 'text', 'text', 'text', 'status', 'final'])
    expect(events[0]).toMatchObject({ answer: { status: 'wird_erzeugt', searchStatus: 'ok' } })
    expect(events[4]).toEqual({ type: 'status', status: 'wird_geprueft' })
    expect(final).toMatchObject({
      status: 'fertig',
      error: null,
      model: 'test',
      revision: t.notebook().revision,
    })
    expect(final.segments).toMatchObject([
      {
        text: '30 Tage.',
        invalidCitation: false,
        citations: [{ title: 'Ordnung', kind: 'txt', page: null }],
      },
      { text: 'Ohne Beleg.', invalidCitation: false, citations: [] },
    ])
    const citation = final.segments[0]?.citations[0]
    const document = t.store.documentText(citation?.documentTextId as string)?.text
    expect(document?.slice(citation?.start, citation?.end)).toBe(citation?.quoted)
    expect(citation?.quoted).toBe('Es gibt 30 Tage 👍 ')
    expect(model.requests[0]?.passages[0]).toEqual({
      title: 'Ordnung',
      headings: ['Urlaub'],
      text: '# Urlaub\n\nEs gibt 30 Tage 👍 Urlaub.',
    })
  })

  it('gibt höchstens 10 Passagen und nur fertige Antworten als Verlauf weiter', async () => {
    const script: AnswerEvent[] = [text('A'), end, text('B'), end]
    const model = scriptedModel(script)
    const t = setup({ model })
    await t.importText('a.txt', Array.from({ length: 12 }, (_, i) => `# Teil ${i}`).join('\n'))
    await ask(t, 'Eins') // ohne stop: unvollständig
    script.push(stop('fertig'))
    await ask(t, 'Zwei')
    await ask(t, 'Drei')
    expect(model.requests.map((r) => r.passages.length)).toEqual([10, 10, 10])
    expect(model.requests[2]?.history).toEqual([{ question: 'Zwei', answer: 'A\n\nB' }])
  })

  it('Regel 10: Antworten werden nie durchsuchbar', async () => {
    const t = setup()
    await t.importText('a.txt', TEXT)
    const before = t.store.snapshot(t.notebookId, 'fake')
    await ask(t)
    expect(t.store.snapshot(t.notebookId, 'fake')).toEqual(before)
  })

  it('fundstellen: gibt die besten drei Passagen wörtlich mit Zitat aus', async () => {
    const t = setup()
    await t.importText('a.txt', `${TEXT}\n\n# Vier\n\n# Fünf`)
    const { final } = await ask(t)
    expect(final).toMatchObject({ status: 'fertig', model: 'fundstellen' })
    expect(final.segments).toHaveLength(3)
    expect(final.segments[0]?.text).toContain('30 Tage')
    for (const s of final.segments)
      expect(s.citations.map((c) => c.quoted)).toEqual([s.text.trimEnd()])
  })
})

describe('Regel 2: ungültige Zitate', () => {
  it.each([
    ['falscher Wortlaut', cite(0, 8, '# Urlaup')],
    ['verschobene Position', cite(1, 9, '# Urlaub')],
    ['über die Passage hinaus', cite(0, 60, TEXT.slice(0, 60))],
    ['negative Position', cite(-1, 3, '# U')],
    ['unbekannte Passage', cite(0, 8, '# Urlaub', 99)],
  ])('%s', async (_name, citation) => {
    const model = scriptedModel([
      text('Satz.'),
      citation,
      cite(0, 8, '# Urlaub'),
      end,
      stop('fertig'),
    ])
    const t = setup({ model })
    await t.importText('a.txt', TEXT)
    const { final } = await ask(t)
    expect(final.status).toBe('unvollstaendig')
    expect(final.error).toMatch(/Zitat/)
    expect(final.segments).toHaveLength(1)
    expect(final.segments[0]).toMatchObject({ text: 'Satz.', invalidCitation: true })
    expect(final.segments[0]?.citations.map((c) => c.quoted)).toEqual(['# Urlaub'])
    expect(t.logs.join()).toMatch(/ungültiges Zitat/)
  })
})

describe('unvollständige Antworten', () => {
  it.each([
    ['ohne stop', [text('Halb')], /abgebrochen/],
    ['abgelehnt', [text('Halb'), stop('abgelehnt')], /abgelehnt/],
    ['abgeschnitten', [text('Halb'), stop('abgeschnitten')], /abgeschnitten/],
    [
      'Ausnahme',
      [
        text('Halb'),
        () => {
          throw new Error('sk-geheim')
        },
      ],
      /ausgefallen/,
    ],
  ])('%s', async (_name, script, reason) => {
    const t = setup({ model: scriptedModel(script) })
    await t.importText('a.txt', TEXT)
    const { final } = await ask(t)
    expect(final.status).toBe('unvollstaendig')
    expect(final.error).toMatch(reason)
    expect(final.error).not.toMatch(/geheim/)
    expect(final.segments.map((s) => s.text)).toEqual(['Halb'])
  })

  it('fertig ohne Inhalt ist nicht fertig', async () => {
    const t = setup({ model: scriptedModel([stop('fertig')]) })
    await t.importText('a.txt', TEXT)
    expect((await ask(t)).final).toMatchObject({ status: 'unvollstaendig', segments: [] })
  })
})

describe('Regel 3: Suche', () => {
  it('ruft bei leerem Bestand weder Embedder noch Modell auf', async () => {
    const model = scriptedModel([])
    const embedder = fakeEmbedder()
    const t = setup({ model, embedder })
    const { events, final } = await ask(t)
    expect(events.map((e) => e.type)).toEqual(['start', 'final'])
    expect(final).toMatchObject({ searchStatus: 'leer', status: 'unvollstaendig' })
    expect(model.requests).toHaveLength(0)
    expect(embedder.calls).toHaveLength(0)
  })

  it('sucht nur in ausgewählten Fassungen', async () => {
    const t = setup()
    const id = await t.importText('a.txt', TEXT)
    const version = t.store.version(id)
    if (!version) throw new Error()
    t.store.setSelected(version, false)
    expect((await ask(t)).final.searchStatus).toBe('leer')
  })

  it('antwortet beim Ausfall des Embedders aus der Stichwortsuche', async () => {
    let down = false
    const model = scriptedModel([])
    const embedder = fakeEmbedder({
      before: () => {
        if (down) throw new Error('aus')
      },
    })
    const t = setup({ model, embedder })
    await t.importText('a.txt', 'Die Reisekosten werden monatlich erstattet.')
    down = true
    const ask1 = await ask(t, 'Wann gibt es Reisekosten?')
    expect(ask1.final.searchStatus).toBe('teilweise')
    expect(model.requests).toHaveLength(1)
    // Ohne Stichworttreffer bleibt offen, ob es etwas gäbe: kein Modellaufruf, keine Entwarnung.
    const ask2 = await ask(t, 'Zebra?')
    expect(ask2.final).toMatchObject({ searchStatus: 'teilweise', status: 'unvollstaendig' })
    expect(ask2.final.error).toContain('heißt nicht')
    expect(model.requests).toHaveLength(1)
  })

  it('meldet den Ausfall beider Suchwege als Fehler, ohne Modellaufruf', async () => {
    let down = false
    const model = scriptedModel([])
    const embedder = fakeEmbedder({
      before: () => {
        if (down) throw new Error('aus')
      },
    })
    const t = setup({ model, embedder })
    await t.importText('a.txt', TEXT)
    down = true
    t.store.keywordHits = () => {
      throw new Error('aus')
    }
    expect((await ask(t)).final).toMatchObject({ searchStatus: 'fehler', status: 'unvollstaendig' })
    expect(model.requests).toHaveLength(0)
  })

  it('antwortet bei fehlenden Vektoren und weist `teilweise` aus', async () => {
    const t = setup()
    await t.importText('a.txt', TEXT)
    await t.importText('b.txt', 'Text')
    const passage = t.store.snapshot(t.notebookId, 'fake').passages[0]
    t.store.saveEmbeddings('altes-modell', [
      { id: passage?.id as string, vector: new Float32Array(3) },
    ])
    expect((await ask(t)).final).toMatchObject({ searchStatus: 'teilweise', status: 'fertig' })
  })
})

describe('Abbruch', () => {
  it('bricht das Modell ab, auch wenn es das Signal ignoriert, und speichert das Bisherige', async () => {
    let seen: AbortSignal | undefined
    const model = scriptedModel([
      text('Halb'),
      (signal) => {
        seen = signal
        client.abort()
        return new Promise(() => {})
      },
    ])
    const client = new AbortController()
    const t = setup({ model })
    await t.importText('a.txt', TEXT)
    const { final } = await ask(t, 'Urlaub', client.signal)
    expect(seen?.aborted).toBe(true)
    expect(final).toMatchObject({ status: 'unvollstaendig', segments: [{ text: 'Halb' }] })
    expect(final.error).toMatch(/Verbindung/)
  })

  it('bricht schon während der Suche ab, ohne Modellaufruf', async () => {
    const client = new AbortController()
    const model = scriptedModel([])
    let hang = false
    const embedder = fakeEmbedder({
      before: () => {
        if (!hang) return
        client.abort()
        return new Promise(() => {})
      },
    })
    const t = setup({ model, embedder })
    await t.importText('a.txt', TEXT)
    hang = true
    const { final } = await ask(t, 'Urlaub', client.signal)
    expect(final.error).toMatch(/Verbindung/)
    expect(model.requests).toHaveLength(0)
  })

  it('stop() beendet laufende Antworten und wartet auf das Speichern', async () => {
    const reached = Promise.withResolvers<void>()
    const model = scriptedModel([
      text('Halb'),
      () => {
        reached.resolve()
        return new Promise(() => {})
      },
    ])
    const t = setup({ model })
    await t.importText('a.txt', TEXT)
    const asking = ask(t)
    await reached.promise
    await t.answers.stop()
    expect(t.store.answers(t.notebookId)[0]).toMatchObject({
      status: 'unvollstaendig',
      error: 'Der Server wurde während der Antwort beendet.',
    })
    await asking
  })

  it('setzt nach einem Absturz hängende Antworten auf unvollständig', async () => {
    const t = setup()
    await t.importText('a.txt', TEXT)
    const { final } = await ask(t)
    const hanging = t.store.createAnswer(t.notebookId, {
      question: 'q',
      searchStatus: 'ok',
      model: 'test',
      revision: 1,
      versionIds: [],
    })
    t.answers.recover()
    expect(t.store.answer(hanging.id)).toMatchObject({ status: 'unvollstaendig' })
    expect(t.store.answer(final.id)).toEqual(final)
  })
})

describe('fester Stand und Löschen', () => {
  it('antwortet auf dem Stand zu Beginn, auch wenn die Quelle währenddessen verschwindet', async () => {
    const model = scriptedModel([
      text('Satz.'),
      () => t.store.deleteSource(t.notebook().sources[0]?.id as string),
      cite(0, 8, '# Urlaub'),
      end,
      stop('fertig'),
    ])
    const t = setup({ model })
    await t.importText('a.txt', TEXT)
    const revision = t.notebook().revision
    const { final } = await ask(t)
    expect(t.notebook().revision).toBe(revision + 1)
    expect(final).toMatchObject({ status: 'fertig', revision })
    expect(final.segments[0]?.citations[0]).toMatchObject({
      documentTextId: null,
      quoted: '# Urlaub',
    })
  })

  it('Regel 7: alte Antworten überleben das Löschen der Quelle', async () => {
    const t = setup()
    await t.importText('a.txt', TEXT)
    const { final } = await ask(t)
    t.store.deleteSource(t.notebook().sources[0]?.id as string)
    const [after] = t.store.answers(t.notebookId)
    expect(after).toEqual({
      ...final,
      segments: final.segments.map((s) => ({
        ...s,
        citations: s.citations.map((c) => ({ ...c, documentTextId: null })),
      })),
    })
  })

  it('nimmt die Seite, auf der das Zitat beginnt, nicht die der Passage', async () => {
    const box = { x: 0, y: 0, width: 1, height: 1 }
    const model = scriptedModel([text('S'), cite(6, 10, 'zwei'), end, stop('fertig')])
    const t = setup({
      model,
      extractors: [
        {
          kind: 'txt',
          parser: 'test',
          extract: async () => ({
            text: 'eins\n\nzwei',
            boxes: [
              { ...box, page: 1, start: 0, end: 4 },
              { ...box, page: 2, start: 6, end: 10 },
            ],
            pages: [],
            pagesWithoutText: [],
          }),
        },
      ],
    })
    await t.importText('a.txt', 'egal')
    expect((await ask(t)).final.segments[0]?.citations[0]?.page).toBe(2)
  })
})

describe('Folgefragen', () => {
  const done = [text('Ja.'), end, stop('fertig')]
  function withRewrite(searchQuestion: NonNullable<AnswerModel['searchQuestion']>) {
    const embedder = fakeEmbedder()
    const searched: string[] = []
    const model = { ...scriptedModel(done), searchQuestion: vi.fn(searchQuestion) }
    const t = setup({
      model,
      embedder: {
        ...embedder,
        embed: (texts, role) => {
          if (role === 'frage') searched.push(...texts)
          return embedder.embed(texts, role)
        },
      },
    })
    return { t, model, searched }
  }

  it('sucht mit der umformulierten Frage, gespeichert und beantwortet wird die eigene', async () => {
    const { t, model, searched } = withRewrite(async () => 'Wie reist man mit der Bahn?')
    await t.importText('a.txt', TEXT)
    await ask(t, 'Urlaub Tage')
    expect(model.searchQuestion).not.toHaveBeenCalled()
    const { final } = await ask(t, 'Und mit der Bahn?')
    expect(model.searchQuestion.mock.calls[0]?.slice(0, 2)).toEqual([
      'Und mit der Bahn?',
      [{ question: 'Urlaub Tage', answer: 'Ja.' }],
    ])
    expect(searched).toEqual(['Urlaub Tage', 'Wie reist man mit der Bahn?'])
    expect(final.question).toBe('Und mit der Bahn?')
    expect(model.requests[1]?.question).toBe('Und mit der Bahn?')
  })

  it('sucht mit der Frage selbst, wenn das Umformulieren scheitert', async () => {
    const { t, searched } = withRewrite(() => Promise.reject(new Error('weg')))
    await t.importText('a.txt', TEXT)
    await ask(t, 'Eins')
    const { final } = await ask(t, 'Zwei')
    expect(searched).toEqual(['Eins', 'Zwei'])
    expect(final.error).toBeNull()
    expect(t.logs.join()).toContain('Folgefrage nicht umformuliert')
  })

  it('wartet nach einem Abbruch nicht auf das Umformulieren', async () => {
    const controller = new AbortController()
    const { t } = withRewrite(() => {
      setTimeout(() => controller.abort())
      return new Promise(() => {})
    })
    await t.importText('a.txt', TEXT)
    await ask(t, 'Eins')
    const { final } = await ask(t, 'Zwei', controller.signal)
    expect(final.error).toBe('Die Verbindung wurde während der Antwort getrennt.')
  })

  it('sucht auf dem Stand nach dem Umformulieren', async () => {
    const { t, model } = withRewrite(async (question) => {
      await t.importText('b.txt', 'Neu dazugekommen.')
      return question
    })
    await t.importText('a.txt', TEXT)
    await ask(t, 'Eins')
    const { final } = await ask(t, 'Zwei')
    expect(final.revision).toBe(t.notebook().revision)
    expect(model.requests[1]?.passages.map((p) => p.title)).toContain('b')
  })
})
