import { describe, expect, it } from 'vitest'
import { loadDiffSet } from './load.ts'
import type { DiffPair } from './schema.ts'
import { validateDiffSet, validatePair } from './validate.ts'

describe('Dokumentpaare für den Wissens-Diff', () => {
  const set = loadDiffSet()

  it('sind vollständig und gültig', () => {
    expect(validateDiffSet(set)).toEqual([])
  })

  it('sind genau 6, bei genau 2 ist der Diff leer', () => {
    expect(set.pairs).toHaveLength(6)
    expect(set.pairs.filter((pair) => pair.changes.length === 0)).toHaveLength(2)
  })

  it('meldet ein fehlendes Paar und eine nicht angemeldete Datei', () => {
    const errors = validateDiffSet({ ...set, pairs: set.pairs.filter((p) => p.kind !== 'layout') })
    expect(errors).toContain('layout: 0 Paare statt 1')
    expect(errors.join('\n')).toContain('in keinem Paar angemeldet')
  })
})

describe('validatePair', () => {
  const base = {
    id: 'x',
    title: 'X',
    documents: { old: 'x/alt.md', new: 'x/neu.md' },
    note: 'Test',
  }
  const same = {
    id: 'ende',
    reason: 'unverändert',
    old: 'Ende.',
    new: 'Ende.',
    note: 'Test',
  } as const

  const layout: DiffPair = { ...base, kind: 'layout', changes: [], unchanged: [same] }
  const typo: DiffPair = {
    ...base,
    kind: 'tippfehler',
    changes: [],
    unchanged: [
      { ...same, id: 'typo', reason: 'tippfehler', old: 'Es kotset 5 €.', new: 'Es kostet 5 €.' },
    ],
  }
  const heading: DiffPair = {
    ...base,
    kind: 'ueberschrift',
    changes: [
      {
        id: 'preis',
        type: 'geändert',
        old: 'Es kostet 5 €.',
        new: 'Es kostet 5 €.',
        scope: { old: '# Neukunden', new: '# Alle Kunden' },
        note: 'Test',
      },
    ],
    unchanged: [{ ...same, old: 'Intro.', new: 'Intro.' }],
  }
  const content: DiffPair = {
    ...base,
    kind: 'inhalt',
    changes: [
      { id: 'preis', type: 'geändert', old: 'Es kostet 5 €.', new: 'Es kostet 6 €.', note: 'Test' },
    ],
    unchanged: [same],
  }
  const headingOld = 'Intro.\n\n# Neukunden\n\nEs kostet 5 €.\n'
  const headingNew = 'Intro.\n\n# Alle Kunden\n\nEs kostet 5 €.\n'

  it.each([
    ['layout', layout, 'Es kostet 5 €. Ende.', 'Es kostet\n  5 €.\n\nEnde.'],
    ['tippfehler', typo, 'Es kotset 5 €. Ende.', 'Es kostet 5 €. Ende.'],
    ['ueberschrift', heading, headingOld, headingNew],
    ['inhalt', content, 'Es kostet 5 €. Ende.', 'Es kostet 6 €. Ende.'],
  ] satisfies [string, DiffPair, string, string][])(
    'nimmt ein gültiges Paar an: %s',
    (_, pair, a, b) => {
      expect(validatePair(pair, a, b)).toEqual([])
    },
  )

  it.each([
    ['mehr als das Layout geändert', layout, 'Es kostet 5 €. Ende.', 'Es kostet 6 €.\nEnde.'],
    ['Fassungen sind identisch', layout, 'Ende.', 'Ende.'],
    ['mehr als der Tippfehler geändert', typo, 'Es kotset 5 €. Ende.', 'Es kostet 5 €. Schluss.'],
    [
      'Tippfehler betrifft mehr als ein Wort',
      { ...typo, unchanged: typo.unchanged.map((u) => ({ ...u, new: 'Es kotset 6 €.' })) },
      'Es kotset 5 €.',
      'Es kotset 6 €.',
    ],
    ['mehr als die Überschrift geändert', heading, headingOld, `${headingNew}Neu.\n`],
    [
      'Zitat steht nicht unter der Überschrift',
      heading,
      'Es kostet 5 €.\n\n# Neukunden\n\nIntro.\n',
      'Es kostet 5 €.\n\n# Alle Kunden\n\nIntro.\n',
    ],
    ['alt: Zitat nicht im Dokument', content, 'Es kostet 4 €. Ende.', 'Es kostet 6 €. Ende.'],
    ['neu: Zitat nicht eindeutig', content, 'Es kostet 5 €. Ende.', 'Es kostet 6 €. Ende. Ende.'],
    ['Satz 3 neu: kein Eintrag', content, 'Es kostet 5 €. Ende.', 'Es kostet 6 €. Ende. Neu.'],
    [
      'Abschnitt passt nicht zu unverändert',
      content,
      'Es kostet 5 €.\n\n# A\n\nEnde.',
      'Es kostet 6 €.\n\n# B\n\nEnde.',
    ],
    [
      'Satz 5 neu: kein Eintrag',
      content,
      'Ende.\n\n# A\n\nEs kostet 5 €. Rest.\n\n# B',
      'Ende.\n\n# A\n\nEs kostet 6 €.\n\n# B\n\nRest.',
    ],
    ['Diff darf nicht leer sein', { ...content, changes: [] }, 'Ende.', 'Ende.'],
    ['Diff muss leer sein', { ...layout, changes: content.changes }, 'Ende.', 'Ende. '],
    [
      'steht noch in der neuen Fassung',
      { ...content, changes: [{ id: 'weg', type: 'entfallen', old: 'Rest.', note: 'Test' }] },
      'Rest. Ende.',
      'Ende. Rest.',
    ],
  ] satisfies [string, DiffPair, string, string][])('meldet: %s', (message, pair, a, b) => {
    expect(validatePair(pair, a, b).join('\n')).toContain(message)
  })
})
