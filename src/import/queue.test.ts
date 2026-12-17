import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { currentAccount } from '../admin/account.ts'
import { ExtractError, type Extractor } from '../extract/extract.ts'
import { txtExtractor } from '../extract/txt.ts'
import { searchInput } from '../passages/input.ts'
import { fakeEmbedder, setup } from '../server/test-setup.ts'
import { MAX_INTERRUPTIONS } from '../store/store.ts'
import { MAX_TEXT_CHARS, passageHash } from './queue.ts'

/** Jeder Absatz eine eigene Passage. */
const long = (count: number) =>
  Array.from({ length: count }, (_, i) => `Absatz ${i} ${'wort '.repeat(120)}ende`).join('\n\n')

function extractor(extract: Extractor['extract']): Extractor {
  return { kind: 'txt', parser: 'test', extract }
}

describe('Ablauf', () => {
  it('macht eine Fassung durchsuchbar und wählt sie aus', async () => {
    const t = setup()
    const text = '# Urlaub\n\nEs gibt 30 Tage 👍.\n\n## Übertrag\n\nBis 31. März.'
    const id = t.register('Ordnung.txt', text)
    expect(t.versionView(id)).toMatchObject({
      selected: false,
      documentTextId: null,
      import: { status: 'wartet', step: 'lesen' },
    })
    const before = t.notebook().revision
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    const version = t.versionView(id)
    expect(version).toMatchObject({
      selected: true,
      import: { status: 'durchsuchbar', step: 'indexieren', done: 2, total: 2, error: null },
    })
    expect(t.notebook().revision).toBe(before + 1)
    expect(t.store.documentText(version.documentTextId as string)?.text).toBe(text)
    expect((t.embedder as ReturnType<typeof fakeEmbedder>).calls).toEqual([
      [
        'Ordnung > Urlaub\n\n# Urlaub\n\nEs gibt 30 Tage 👍.',
        'Ordnung > Urlaub > Übertrag\n\n## Übertrag\n\nBis 31. März.',
      ],
    ])
  })

  it('indexiert unter dem Konto des Notebooks, damit bezahlte Embeddings dessen Grenze treffen', async () => {
    const accounts: (string | null)[] = []
    const inner = fakeEmbedder()
    const t = setup({
      embedder: {
        model: inner.model,
        embed: (texts, kind) => {
          accounts.push(currentAccount())
          return inner.embed(texts, kind)
        },
      },
    })
    t.register('Ordnung.txt', 'Text')
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(accounts).toEqual([t.store.ownerOf(t.notebookId)])
    expect(accounts[0]).not.toBeNull()
  })

  it('bildet Eingabe und Hash fest', () => {
    expect(searchInput('T', ['A', 'B'], 'x')).toBe('T > A > B\n\nx')
    expect(passageHash('a\n  ü', ['H'])).toBe(passageHash('a ü', ['H']))
    expect(passageHash('a', ['H'])).not.toBe(passageHash('a', ['I']))
    expect(passageHash('a', ['H'])).not.toBe(passageHash('A', ['H']))
  })

  it('merkt sich je Passage die Seite', async () => {
    const box = { x: 0, y: 0, width: 1, height: 1 }
    const t = setup({
      extractors: [
        extractor(async () => ({
          text: '# Eins\n\n# Zwei',
          boxes: [
            { ...box, page: 1, start: 0, end: 6 },
            { ...box, page: 2, start: 8, end: 14 },
          ],
          pages: [],
          pagesWithoutText: [],
        })),
      ],
    })
    await t.importText('a.txt', 'egal')
    expect(t.store.snapshot(t.notebookId, 'fake').passages.map((p) => p.page)).toEqual([1, 2])
  })

  it('verarbeitet je Notebook nur einen Import gleichzeitig, der Reihe nach', async () => {
    let active = 0
    let most = 0
    const order: string[] = []
    const t = setup({
      extractors: [
        extractor(async (bytes) => {
          most = Math.max(most, ++active)
          await new Promise((r) => setTimeout(r, 5))
          active--
          order.push(new TextDecoder().decode(bytes))
          return txtExtractor.extract(bytes)
        }),
      ],
    })
    for (const name of ['eins', 'zwei', 'drei']) {
      t.register(`${name}.txt`, name)
      t.imports.wake(t.notebookId)
    }
    await t.imports.idle()
    expect(most).toBe(1)
    expect(order).toEqual(['eins', 'zwei', 'drei'])
  })
})

describe('Fehler und Wiederaufnahme', () => {
  it('bettet nach einem Abbruch nur den Rest ein', async () => {
    let calls = 0
    const embedder = fakeEmbedder({
      before: () => {
        if (++calls === 3) throw new Error('ECONNREFUSED 10.0.0.1')
      },
    })
    const t = setup({ embedder })
    const id = await t.importText('a.txt', long(40))
    expect(t.versionView(id)).toMatchObject({
      selected: false,
      import: { status: 'fehler', step: 'indexieren', done: 32, total: 40, retryable: true },
    })
    expect(t.versionView(id).import.error).not.toMatch(/ECONN|10\.0/)
    expect(t.logs.join()).toMatch(/ECONNREFUSED/)

    expect(t.store.retryImport(id)).toBe(true)
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(embedder.calls.map((c) => c.length)).toEqual([16, 16, 8, 8])
    expect(t.versionView(id)).toMatchObject({
      selected: true,
      import: { status: 'durchsuchbar', done: 40, total: 40, error: null },
    })
    expect(t.store.retryImport(id)).toBe(false)
  })

  it('zeigt Extraktionsfehler wörtlich, andere nur allgemein', async () => {
    const errors = [new ExtractError('Das PDF ist verschlüsselt.'), new Error('/geheim/pfad')]
    const t = setup({ extractors: [extractor(() => Promise.reject(errors.shift()))] })
    const a = await t.importText('a.txt', 'a')
    const b = await t.importText('b.txt', 'b')
    expect(t.versionView(a).import.error).toBe('Das PDF ist verschlüsselt.')
    expect(t.versionView(b).import.error).toBe('Die Datei konnte nicht gelesen werden.')
    expect(t.logs.join()).toMatch(/geheim/)
  })

  it('lehnt zu langen Text ab, bevor etwas eingebettet wird', async () => {
    const t = setup()
    const fits = await t.importText('a.txt', 'wort '.repeat(MAX_TEXT_CHARS / 5 - 1))
    expect(t.versionView(fits).import.status).toBe('durchsuchbar')
    const { calls } = t.embedder as ReturnType<typeof fakeEmbedder>
    const before = calls.length
    const tooLong = await t.importText('b.txt', 'x'.repeat(MAX_TEXT_CHARS + 1))
    expect(t.versionView(tooLong).import).toMatchObject({
      status: 'fehler',
      retryable: false,
      error: 'Das Dokument ist zu lang: 100.001 Zeichen Text, möglich sind 100.000. Teile es auf.',
    })
    expect(calls).toHaveLength(before)
  })

  it('meldet Dokumente ohne Text und blockiert den nächsten Import nicht', async () => {
    const t = setup()
    const empty = t.register('leer.txt', ' \n\n ')
    const next = t.register('b.txt', 'Text')
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(t.versionView(empty).import).toMatchObject({
      status: 'fehler',
      step: 'lesen',
      retryable: false,
    })
    expect(t.versionView(next).import.status).toBe('durchsuchbar')
  })

  it.each(['lesen', 'zerlegen', 'indexieren'] as const)(
    'ist ab „%s“ wiederholbar',
    async (step) => {
      const t = setup()
      const id = await t.importText('a.txt', '# A\n\nText\n\n# B')
      const before = t.store.snapshot(t.notebookId, 'fake')
      const view = t.notebook()
      t.store.beginImportStep(id, step)
      t.imports.resume()
      await t.imports.idle()
      expect(t.store.snapshot(t.notebookId, 'fake')).toEqual(before)
      expect(t.notebook()).toEqual(view)
    },
  )

  it('läuft nach einem Serverneustart an derselben Stelle weiter', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ancs-neustart-'))
    const dbPath = join(dir, 'db')
    let release = () => {}
    const reached = Promise.withResolvers<void>()
    let calls = 0
    const first = setup({
      dir,
      dbPath,
      embedder: fakeEmbedder({
        before: () => {
          if (++calls < 2) return
          reached.resolve()
          return new Promise<void>((r) => {
            release = r
          })
        },
      }),
    })
    const id = first.register('a.txt', long(20))
    const waiting = first.register('b.txt', 'wartet noch')
    first.imports.wake(first.notebookId)
    await reached.promise
    first.imports.stop()
    first.store.close()
    release()
    await first.imports.idle()
    expect(first.logs).toEqual([])

    const second = setup({ dir, dbPath })
    // Geordnet beendet: wartet wieder und zählt nicht als Absturz.
    expect(second.versionView(id).import).toMatchObject({ status: 'wartet', done: 16, total: 20 })
    second.imports.resume()
    await second.imports.idle()
    expect(second.versionView(id).import).toMatchObject({ status: 'durchsuchbar', done: 20 })
    expect(second.versionView(waiting).import.status).toBe('durchsuchbar')
    expect((second.embedder as ReturnType<typeof fakeEmbedder>).calls.map((c) => c.length)).toEqual(
      [4, 1],
    )
  })

  it('gibt einen Import auf, der den Server immer wieder mitreißt', () => {
    const t = setup()
    const id = t.register('a.txt', 'Text')
    for (let i = 1; i <= MAX_INTERRUPTIONS; i++) {
      expect(t.store.nextImport(t.notebookId)).toBe(id)
      t.store.beginImportStep(id, 'lesen')
      t.store.requeueImports('fake')
    }
    expect(t.store.nextImport(t.notebookId)).toBeNull()
    expect(t.versionView(id).import).toMatchObject({ status: 'fehler', retryable: true })
    expect(t.store.retryImport(id)).toBe(true)
    expect(t.store.nextImport(t.notebookId)).toBe(id)
  })

  it('zählt nach einer Wiederholung von vorn', () => {
    const t = setup()
    const id = t.register('a.txt', 'Text')
    const crash = () => {
      t.store.beginImportStep(id, 'lesen')
      t.store.requeueImports('fake')
    }
    for (let i = 1; i < MAX_INTERRUPTIONS; i++) crash()
    t.store.beginImportStep(id, 'lesen')
    t.store.failImport(id, 'Netz weg', true)
    t.store.retryImport(id)
    crash()
    expect(t.versionView(id).import.status).toBe('wartet')
  })

  it('zählt ein geordnetes Ende nicht als Absturz', () => {
    const t = setup()
    const id = t.register('a.txt', 'Text')
    for (let i = 1; i <= MAX_INTERRUPTIONS; i++) {
      t.store.beginImportStep(id, 'lesen')
      t.store.pauseImports()
      t.store.requeueImports('fake')
    }
    expect(t.versionView(id).import.status).toBe('wartet')
  })

  it('gibt neues Einbetten einer durchsuchbaren Fassung nie als Fehler auf', async () => {
    const t = setup()
    const id = await t.importText('a.txt', 'Text')
    for (let i = 1; i <= MAX_INTERRUPTIONS; i++) {
      t.store.beginImportStep(id, 'indexieren')
      t.store.requeueImports('fake')
    }
    expect(t.versionView(id)).toMatchObject({ selected: true, import: { status: 'wartet' } })
  })

  it('Regel 8: bettet bei neuem Modell neu ein, ohne die Auswahl zu ändern', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ancs-modell-'))
    const dbPath = join(dir, 'db')
    const first = setup({ dir, dbPath })
    const id = await first.importText('a.txt', 'Text')
    const version = first.store.version(id)
    if (!version) throw new Error()
    first.store.setSelected(version, false)
    const before = first.notebook()

    const second = setup({ dir, dbPath, embedder: fakeEmbedder({ model: 'neu' }) })
    second.imports.resume()
    await second.imports.idle()
    expect(second.notebook()).toEqual(before)
    second.store.setSelected(version, true)
    expect(second.store.snapshot(second.notebookId, 'neu').passages[0]?.vector).not.toBeNull()
    expect(second.store.snapshot(second.notebookId, 'fake').passages[0]?.vector).toBeNull()
  })
})

describe('Löschen während des Imports', () => {
  it.each(['lesen', 'indexieren'])('endet in „%s“ sauber', async (step) => {
    const remove = () => {
      const source = t.notebook().sources[0]
      if (source?.title === 'weg') t.store.deleteSource(source.id)
    }
    const t = setup({
      embedder: fakeEmbedder({ before: () => step === 'indexieren' && remove() }),
      extractors: [
        extractor(async (bytes) => {
          if (step === 'lesen') remove()
          return txtExtractor.extract(bytes)
        }),
      ],
    })
    t.register('weg.txt', long(20))
    const next = t.register('bleibt.txt', 'Text')
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(t.logs).toEqual([])
    expect(t.notebook().sources.map((s) => s.title)).toEqual(['bleibt'])
    expect(t.versionView(next).import.status).toBe('durchsuchbar')
    expect(t.store.snapshot(t.notebookId, 'fake').passages).toHaveLength(1)
  })
})

describe('Fassungen', () => {
  it('Regel 1 und 5: neue Fassung ändert nur die Auswahl, die alte bleibt wählbar', async () => {
    const t = setup()
    const v1 = await t.importText('a.txt', 'Preis 10 Euro')
    const textId = t.versionView(v1).documentTextId as string
    const source = t.notebook().sources[0]?.id as string
    const other = await t.importText('b.txt', 'Andere Quelle')
    const v2 = await t.importText('a-neu.txt', 'Preis 12 Euro', source)

    expect(t.notebook().sources[0]?.versions.map((v) => v.id)).toEqual([v2, v1])
    expect([v1, v2, other].map((v) => t.versionView(v).selected)).toEqual([false, true, true])
    expect(t.store.documentText(textId)?.text).toBe('Preis 10 Euro')

    const version = t.store.version(v1)
    if (!version) throw new Error()
    t.store.setSelected(version, true)
    expect([v1, v2].map((v) => t.versionView(v).selected)).toEqual([true, true])
    expect(t.store.snapshot(t.notebookId, 'fake').versionIds).toEqual([v1, other, v2])
  })

  it('lässt die alte Fassung ausgewählt, solange und falls die neue scheitert', async () => {
    const t = setup()
    const v1 = await t.importText('a.txt', 'alt')
    const v2 = await t.importText('a.txt', '   ', t.notebook().sources[0]?.id)
    expect(t.versionView(v2).import.status).toBe('fehler')
    expect([v1, v2].map((v) => t.versionView(v).selected)).toEqual([true, false])
  })

  it('eine spät wiederholte alte Fassung verdrängt die neuere nicht', async () => {
    let down = true
    const t = setup({
      embedder: fakeEmbedder({
        before: () => {
          if (down) throw new Error('aus')
        },
      }),
    })
    const v1 = await t.importText('a.txt', 'alt')
    down = false
    const v2 = await t.importText('a.txt', 'neu', t.notebook().sources[0]?.id)
    t.store.retryImport(v1)
    t.imports.wake(t.notebookId)
    await t.imports.idle()
    expect(t.versionView(v1).import.status).toBe('durchsuchbar')
    expect([v1, v2].map((v) => t.versionView(v).selected)).toEqual([false, true])
  })
})
