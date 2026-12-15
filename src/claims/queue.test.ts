import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ImportQueue } from '../import/queue.ts'
import { type StructuredModel, StructuredModelError } from '../model/structured.ts'
import { FAKE_USAGE, fakeStructuredModel } from '../model/structured-fixture.ts'
import { setup } from '../server/test-setup.ts'
import { hashBytes } from '../store/files.ts'
import { KnowledgeQueue } from './queue.ts'
import { computeStates } from './state.ts'

type Kind = 'bedingungen' | 'erschliessen' | 'einordnen' | 'gegenpruefen' | 'nachpruefen'

function kindOf(user: string): Kind {
  if (user.includes('### Passage ')) return 'erschliessen'
  if (user.includes('### Kandidaten ')) return 'einordnen'
  if (!user.includes('### Aussagen ')) return 'bedingungen'
  return user.includes('### Dokument ') ? 'nachpruefen' : 'gegenpruefen'
}

const claimLines = (user: string, pattern: RegExp) =>
  [...user.matchAll(pattern)].map((m) => JSON.parse(m[1] as string) as Record<string, string>)

/**
 * Liest jede Zeile „Merkmal: Wert“ als Aussage und „Gilt …“ als Bedingung. Gleiches Merkmal mit
 * anderem Wert widerspricht sich, bis eine Stelle sagt, dass ein Wert ersetzt ist.
 */
function read(user: string): unknown {
  switch (kindOf(user)) {
    case 'bedingungen':
      return {
        conditions: [...user.matchAll(/^Gilt .+$/gm)].map(([quote]) => ({
          quote,
          kind: 'geltungsbereich',
        })),
      }
    case 'erschliessen': {
      const passage = user.slice(user.indexOf('### Passage '))
      return {
        claims: [...passage.matchAll(/^(\w+): (.+)$/gm)].map(([quote, attribute, value]) => ({
          quote,
          subject: 'Vertrag',
          attribute,
          value,
          unit: null,
          basis: null,
          negated: false,
          modality: 'gilt',
          scope: null,
          period: null,
        })),
      }
    }
    case 'einordnen': {
      const [claim] = claimLines(user, /^(\{.+\})$/gm)
      const results = claimLines(user, /^Kandidat \d+: (.+)$/gm).map((other, i) => ({
        candidate: i + 1,
        evidence: [],
        kind:
          other.Merkmal !== claim?.Merkmal
            ? 'ohne Bezug'
            : other.Wert === claim?.Wert
              ? 'gleich'
              : 'widerspricht',
        question: null,
      }))
      return { results }
    }
    case 'gegenpruefen': {
      const sides = claimLines(user, /^Aussage \d: (.+)$/gm)
      const places = user.split(/^(?=### Stelle \d)/m).slice(1)
      const at = places.findIndex((place) => place.includes('ist ersetzt'))
      const quote = /^.+ ist ersetzt.*$/m.exec(places[at] ?? '')?.[0] ?? ''
      const loser = quote ? sides.findIndex((side) => quote.startsWith(`${side.Wert} `)) : -1
      return {
        supported1: true,
        supported2: true,
        evidence: loser < 0 ? [] : [{ place: at + 1, quote }],
        verdict: loser < 0 ? 'widerspricht' : loser === 0 ? '2 löst 1 ab' : '1 löst 2 ab',
        extent: 'ganz',
        question: null,
      }
    }
    case 'nachpruefen':
      return {
        results: [...user.matchAll(/^(\d+)\. Gegenstand/gm)].map(([, nr]) => ({
          nr: Number(nr),
          quote: null,
          result: 'nein',
        })),
      }
  }
}

/** `before` läuft vor jeder Antwort des Modells und darf warten oder werfen. */
function open(
  options: {
    before?: (kind: Kind, user: string, signal: AbortSignal) => unknown
    waitForQuiet?: (signal: AbortSignal) => Promise<void>
    dbPath?: string
    modelName?: string
  } = {},
) {
  const t = setup(options.dbPath ? { dbPath: options.dbPath } : {})
  const reader = fakeStructuredModel(({ user }) => read(user))
  const calls: Kind[] = []
  const load = { active: 0, most: 0 }
  const model: StructuredModel = {
    name: options.modelName ?? reader.name,
    async generate(request, signal) {
      load.most = Math.max(load.most, ++load.active)
      try {
        const kind = kindOf(request.user)
        calls.push(kind)
        await options.before?.(kind, request.user, signal)
        return await reader.generate(request, signal)
      } finally {
        load.active--
      }
    },
  }
  const knowledge = new KnowledgeQueue({
    store: t.store,
    model,
    embeddingModel: t.embedder.model,
    waitForQuiet: options.waitForQuiet ?? (async () => {}),
    log: t.log,
  })
  const { store, files, extractors, embedder, log } = t
  const imports = new ImportQueue({
    store,
    files,
    extractors,
    embedder,
    log,
    onSearchable: (id) => knowledge.enqueue(id),
  })
  /** Importiert, ohne auf das Erschließen zu warten. */
  const importOnly = async (name: string, text: string, sourceId: string | null = null) => {
    const versionId = t.register(`${name}.txt`, text, sourceId)
    imports.wake(t.notebookId)
    await imports.idle()
    return versionId
  }
  const add = async (name: string, text: string, sourceId: string | null = null) => {
    const versionId = await importOnly(name, text, sourceId)
    await knowledge.idle()
    return versionId
  }
  const { claims } = store
  const runOf = (versionId: string) => {
    const run = claims.latestRun(versionId)
    if (!run) throw new Error('Kein Lauf')
    return run
  }
  const claimsOf = (versionId: string) => claims.claimsOfRun(runOf(versionId).id)
  const sourceOf = (versionId: string) => store.version(versionId)?.sourceId as string
  const statesOf = (versionId: string) => {
    const states = computeStates(claims.stateInput(t.notebookId)).claims
    return claimsOf(versionId).map((c) => states.get(c.id)?.state)
  }
  return {
    ...t,
    imports,
    knowledge,
    calls,
    load,
    requests: reader.requests,
    importOnly,
    add,
    claims,
    runOf,
    claimsOf,
    sourceOf,
    statesOf,
  }
}

/** Je Überschrift eine Passage. */
const CONTRACT = '# Tarif\n\nPreis: 49 Euro\n\n# Ende\n\nFrist: 4 Wochen'
const count = (calls: Kind[], kind: Kind) => calls.filter((c) => c === kind).length
const tempDb = () => join(mkdtempSync(join(tmpdir(), 'everlast-queue-')), 'test.db')

describe('Ablauf', () => {
  it('erschließt nach dem Import und gleicht ab', async () => {
    const t = open()
    const a = await t.add('Alt', CONTRACT)
    expect(t.runOf(a)).toMatchObject({
      step: 'abgleichen',
      status: 'fertig',
      done: 2,
      total: 2,
      error: null,
      // Bedingungen, zwei Passagen und der Vergleich innerhalb des Dokuments
      inputTokens: 4 * FAKE_USAGE.inputTokens,
      outputTokens: 4 * FAKE_USAGE.outputTokens,
    })
    const b = await t.add('Neu', '# Tarif\n\nPreis: 59 Euro')
    expect(t.claimsOf(b)).toMatchObject([{ value: '59 Euro', supported: 'ja', reconciled: true }])
    expect(t.statesOf(a)).toEqual(['umstritten', 'kein Widerspruch bekannt'])
    expect(t.statesOf(b)).toEqual(['umstritten'])
    const kinds = t.claims.relationsOfNotebook(t.notebookId).map((r) => r.kind)
    expect(kinds.sort()).toEqual(['ohne Bezug', 'ohne Bezug', 'widerspricht'])
    // Titel und Text beider Seiten erreichen die Gegenprüfung.
    const check = t.requests.findLast((r) => kindOf(r.user) === 'gegenpruefen')?.user
    for (const part of ['Titel: Alt', 'Titel: Neu', '# Tarif\n\nPreis: 49 Euro']) {
      expect(check).toContain(part)
    }
    expect(t.logs).toEqual([])
  })

  it('zeigt den Fortschritt je Passage und je Aussage', async () => {
    const seen: unknown[] = []
    const t = open({
      before: () => {
        const [run] = t.claims.latestRuns(t.notebookId)
        seen.push([run?.step, run?.status, run?.done, run?.total])
      },
    })
    await t.add('Alt', `${CONTRACT}\n\n# Ort\n\nSitz: Bonn`)
    expect(seen).toEqual([
      ['erschliessen', 'laeuft', 0, 3],
      ['erschliessen', 'laeuft', 0, 3],
      ['erschliessen', 'laeuft', 1, 3],
      ['erschliessen', 'laeuft', 2, 3],
      ['abgleichen', 'laeuft', 0, 3],
      ['abgleichen', 'laeuft', 1, 3],
    ])
  })

  it('löst den Widerspruch auf, wenn die Klarstellung zuerst kam', async () => {
    const t = open()
    await t.add('Klarstellung', 'Zum Preis im Vertrag:\n49 Euro ist ersetzt.\nStand: Mai')
    const old = await t.add('Alt', '# Tarif\n\nPreis: 49 Euro')
    const current = await t.add('Neu', '# Tarif\n\nPreis: 59 Euro')
    expect(t.statesOf(old)).toEqual(['überholt'])
    expect(t.statesOf(current)).toEqual(['kein Widerspruch bekannt'])
  })

  it('löst ihn auch auf, wenn sie zuletzt kommt', async () => {
    const t = open()
    const old = await t.add('Alt', '# Tarif\n\nPreis: 49 Euro')
    await t.add('Neu', '# Tarif\n\nPreis: 59 Euro')
    expect(t.statesOf(old)).toEqual(['umstritten'])
    await t.add('Klarstellung', 'Zum Preis im Vertrag:\n49 Euro ist ersetzt.\nStand: Mai')
    expect(t.statesOf(old)).toEqual(['überholt'])
  })

  it('vergleicht auch mit abgewählten Fassungen', async () => {
    const t = open()
    const a = await t.add('Alt', '# Tarif\n\nPreis: 49 Euro')
    const version = t.store.version(a)
    if (version) t.store.setSelected(version, false)
    await t.add('Neu', '# Tarif\n\nPreis: 59 Euro')
    expect(t.statesOf(a)).toEqual(['umstritten'])
  })
})

describe('Fehler und Wiederaufnahme', () => {
  it('macht nach einem Neustart weiter, ohne Gespeichertes zu wiederholen', async () => {
    const dbPath = tempDb()
    // Einmal mitten im Erschließen, einmal mitten im Abgleichen.
    const stopAt = (kind: Kind, nth: number) => {
      const t = open({
        dbPath,
        before: (called, _, signal) => {
          if (called !== kind || count(t.calls, kind) !== nth) return
          t.knowledge.stop()
          signal.throwIfAborted()
        },
      })
      return t
    }
    const first = stopAt('erschliessen', 2)
    const id = await first.add('Alt', `${CONTRACT}\n\n# Ort\n\nSitz: Bonn`)
    expect(first.runOf(id)).toMatchObject({ step: 'erschliessen', status: 'laeuft', done: 1 })
    first.store.close()

    const second = stopAt('einordnen', 2)
    second.knowledge.resume()
    await second.knowledge.idle()
    expect(second.calls).toEqual(['erschliessen', 'erschliessen', 'einordnen', 'einordnen'])
    expect(second.runOf(id)).toMatchObject({ step: 'abgleichen', status: 'laeuft', done: 1 })
    second.store.close()

    const third = open({ dbPath })
    third.knowledge.resume()
    await third.knowledge.idle()
    expect(third.calls).toEqual(['einordnen'])
    expect(third.runOf(id)).toMatchObject({ status: 'fertig', done: 3, total: 3 })
    expect(third.claims.relationsOfNotebook(third.notebookId)).toHaveLength(3)
    third.store.close()

    // Ein anderes Modell erschließt neu, dasselbe nicht.
    const same = open({ dbPath })
    same.knowledge.resume()
    await same.knowledge.idle()
    expect(same.calls).toEqual([])
    same.store.close()
    const other = open({ dbPath, modelName: 'anderes' })
    other.knowledge.resume()
    await other.knowledge.idle()
    expect(count(other.calls, 'erschliessen')).toBe(3)
    expect(other.runOf(id)).toMatchObject({ status: 'fertig', model: 'anderes' })
  })

  it.each(['erschliessen', 'einordnen'] as const)(
    'zeigt einen Fehler beim %s und macht nach „Wiederholen“ dort weiter',
    async (kind) => {
      let broken = true
      const t = open({
        before: (called) => {
          if (!broken || called !== kind || count(t.calls, kind) !== 2) return
          throw new StructuredModelError('anfrage', 'ECONNREFUSED 10.0.0.1', FAKE_USAGE)
        },
      })
      const id = await t.add('Alt', `${CONTRACT}\n\n# Ort\n\nSitz: Bonn`)
      expect(t.versionView(id)).toMatchObject({
        selected: true,
        import: { status: 'durchsuchbar' },
      })
      const failed = t.runOf(id)
      expect(failed).toMatchObject({ status: 'fehler', done: 1, total: 3, retryable: true })
      expect(failed.error).toContain('nicht erreichbar')
      expect(failed.error).not.toContain('10.0.0.1')
      expect(failed.inputTokens).toBe(t.calls.length * FAKE_USAGE.inputTokens)

      broken = false
      const before = t.calls.length
      expect(t.knowledge.retry(id)).toBe(true)
      await t.knowledge.idle()
      expect(t.runOf(id)).toMatchObject({ id: failed.id, status: 'fertig', error: null })
      expect(t.calls.slice(before)).toEqual(
        kind === 'erschliessen'
          ? ['erschliessen', 'erschliessen', 'einordnen', 'einordnen']
          : ['einordnen'],
      )
      expect(t.knowledge.retry(id)).toBe(false)
    },
  )

  it('arbeitet nach einem gescheiterten Lauf den nächsten ab', async () => {
    const t = open({
      before: (_, user) => {
        if (user.includes('Titel: Kaputt')) throw new Error('unerwartet')
      },
    })
    const broken = await t.importOnly('Kaputt', CONTRACT)
    const good = await t.add('Gut', '# Tarif\n\nPreis: 59 Euro')
    expect(t.runOf(broken).status).toBe('fehler')
    expect(t.runOf(good).status).toBe('fertig')
  })

  it.each(['wartet', 'laeuft'])('beginnt neu, wenn der Text anders zerlegt ist: %s', async (at) => {
    const resplit = () => {
      const document = t.store.textOfVersion(id)
      if (!document) throw new Error('Kein Text')
      const whole = { start: 0, end: document.text.length, page: null, headings: [], hash: 'neu' }
      t.store.replacePassages(id, document.id, [whole])
    }
    let id = ''
    let broken = at === 'wartet'
    const t = open({
      before: (kind) => {
        if (kind !== 'erschliessen' || count(t.calls, kind) !== 2) return
        id = t.store.claims.latestRuns(t.notebookId)[0]?.versionId as string
        if (broken) throw new Error('Pause')
        resplit()
      },
    })
    await t.add('Alt', CONTRACT)
    const first = t.claims.latestRun(id)
    if (broken) {
      // Wartet schon, und erst danach ändert sich die Zerlegung.
      broken = false
      expect(t.knowledge.retry(id)).toBe(true)
      resplit()
      await t.knowledge.idle()
      expect(t.runOf(id).id).not.toBe(first?.id)
    }
    expect(t.runOf(id)).toMatchObject({ status: 'fertig', done: 2, total: 2 })
    expect(new Set(t.claimsOf(id).map((c) => c.passageStart))).toEqual(new Set([0]))
  })
})

describe('Vorrang und Abbruch', () => {
  it('wartet vor jedem Aufruf auf die Frage und macht danach weiter', async () => {
    let waits = 0
    const gate = Promise.withResolvers<void>()
    const reached = Promise.withResolvers<void>()
    const t = open({
      waitForQuiet: async () => {
        waits++
        // Mitten in `reconcileClaim`: zwischen Einordnen und Gegenprüfen.
        if (t.calls.at(-1) !== 'einordnen' || count(t.calls, 'gegenpruefen') > 0) return
        reached.resolve()
        await gate.promise
      },
    })
    await t.importOnly('Alt', '# Tarif\n\nPreis: 49 Euro')
    await t.importOnly('Neu', '# Tarif\n\nPreis: 59 Euro')
    await reached.promise
    const before = t.calls.length
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(t.calls).toHaveLength(before)
    gate.resolve()
    await t.knowledge.idle()
    expect(count(t.calls, 'gegenpruefen')).toBe(1)
    expect(waits).toBe(t.calls.length)
  })

  it('ruft das Modell über alle Notebooks nur einmal zur Zeit', async () => {
    const t = open({ before: () => new Promise((resolve) => setTimeout(resolve, 2)) })
    const second = t.store.createNotebook('Zweites')
    const bytes = new TextEncoder().encode('# Tarif\n\nPreis: 59 Euro')
    const hash = hashBytes(bytes)
    t.files.write(hash, bytes)
    const other = t.store.registerVersion({
      notebookId: second.id,
      sourceId: null,
      title: 'Neu',
      fileName: 'Neu.txt',
      kind: 'txt',
      hash,
    })
    t.imports.wake(second.id)
    const id = await t.importOnly('Alt', '# Tarif\n\nPreis: 49 Euro')
    await t.imports.idle()
    await t.knowledge.idle()
    expect(t.load.most).toBe(1)
    expect(t.runOf(id).status).toBe('fertig')
    expect(other.ok && t.runOf(other.versionId).status).toBe('fertig')
    // Notebooks teilen kein Wissen.
    expect(t.statesOf(id)).toEqual(['kein Widerspruch bekannt'])
  })

  it('beendet auch das Warten auf eine Frage', async () => {
    const t = open({ waitForQuiet: () => new Promise(() => {}) })
    const id = await t.importOnly('Alt', CONTRACT)
    await new Promise((resolve) => setTimeout(resolve, 5))
    t.knowledge.stop()
    await t.knowledge.idle()
    expect(t.calls).toEqual([])
    expect(t.runOf(id)).toMatchObject({ status: 'laeuft', error: null })
  })

  it.each([true, false])('bricht für ein gelöschtes Dokument ab, mit Hinweis: %s', async (told) => {
    let aborted = false
    const t = open({
      before: (kind, user, signal) => {
        if (kind !== 'einordnen' || !user.includes('Titel: Weg')) return
        const [source] = t.notebook().sources.filter((s) => s.title === 'Weg')
        t.store.deleteSource(source?.id as string)
        if (told) t.knowledge.sourcesChanged()
        aborted = signal.aborted
      },
    })
    // Widerspricht sich selbst: Auf das Einordnen folgte sonst eine Gegenprüfung.
    await t.importOnly('Weg', '# Heute\n\nPreis: 49 Euro\n\n# Morgen\n\nPreis: 69 Euro')
    const other = await t.add('Bleibt', '# Tarif\n\nPreis: 59 Euro')
    expect(aborted).toBe(told)
    expect(count(t.calls, 'gegenpruefen')).toBe(0)
    expect(t.runOf(other).status).toBe('fertig')
    expect(t.claims.latestRuns(t.notebookId)).toHaveLength(1)
    expect(t.statesOf(other)).toEqual(['kein Widerspruch bekannt'])
    expect(t.logs).toEqual([])
  })
})

describe('Neue Fassung', () => {
  it('schickt bei gleichem Text keine Passage an das Modell', async () => {
    const t = open()
    const other = await t.add('Anderer', '# Tarif\n\nPreis: 59 Euro')
    const before = await t.add('Vertrag', CONTRACT)
    const calls = t.calls.length
    const text = CONTRACT.replace('49 Euro', '49  Euro').replaceAll('\n\n', '\n\n\n')
    const after = await t.add('Vertrag', text, t.sourceOf(before))
    expect(t.calls).toHaveLength(calls)
    expect(t.runOf(after)).toMatchObject({
      status: 'fertig',
      basisId: t.runOf(before).id,
      done: 2,
      total: 2,
      inputTokens: 0,
    })
    expect(t.claimsOf(after).map((c) => c.carriedFrom)).toEqual(t.claimsOf(before).map((c) => c.id))
    expect(t.statesOf(after)).toEqual(['umstritten', 'kein Widerspruch bekannt'])
    expect(t.statesOf(other)).toEqual(['umstritten'])
    expect(t.claims.rechecks(t.runOf(after).id).size).toBe(0)
  })

  it('erschließt nur geänderte Passagen und prüft fehlende Aussagen nach', async () => {
    const t = open()
    const before = await t.add('Vertrag', `Gilt in Bonn.\n\n${CONTRACT}\n\n# Ort\n\nSitz: Bonn`)
    const calls = t.calls.length
    const after = await t.add(
      'Vertrag',
      `Gilt in Bonn.\n\n${CONTRACT.replace('49', '59')}`,
      t.sourceOf(before),
    )
    const added = t.calls.slice(calls)
    expect(count(added, 'bedingungen')).toBe(1)
    expect(count(added, 'erschliessen')).toBe(1)
    expect(count(added, 'nachpruefen')).toBe(1)
    const [price, term, place] = t.claimsOf(before)
    expect(t.claimsOf(after).map((c) => c.carriedFrom)).toEqual([null, term?.id])
    expect([...t.claims.rechecks(t.runOf(after).id)]).toEqual([[place?.id, 'nein']])
    expect(price?.value).toBe('49 Euro')
  })

  it('erschließt alles neu, wenn eine Bedingung des Dokuments anders ist', async () => {
    const t = open()
    const before = await t.add('Vertrag', `Gilt in Bonn.\n\n${CONTRACT}`)
    const calls = t.calls.length
    const after = await t.add('Vertrag', `Gilt in Köln.\n\n${CONTRACT}`, t.sourceOf(before))
    expect(count(t.calls.slice(calls), 'erschliessen')).toBe(3)
    expect(t.runOf(after).basisId).toBeNull()
    expect(t.claimsOf(after).every((c) => c.carriedFrom === null)).toBe(true)
  })

  it('übernimmt auch, wenn die Zuordnung erst später feststeht', async () => {
    const t = open()
    const before = await t.add('Vertrag', CONTRACT)
    const after = await t.add('Vertrag', `${CONTRACT}\n`)
    const calls = t.calls.length
    const first = t.runOf(after).id
    expect(t.store.resolveSuggestion(t.sourceOf(after), true).ok).toBe(true)
    t.knowledge.enqueue(after, true)
    await t.knowledge.idle()
    expect(t.calls).toHaveLength(calls)
    expect(t.runOf(after)).toMatchObject({ status: 'fertig', basisId: t.runOf(before).id })
    expect(t.runOf(after).id).not.toBe(first)
  })
})
