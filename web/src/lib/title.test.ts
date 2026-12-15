import { expect, it } from 'vitest'
import type { SourceView, VersionView } from '../../../src/shared/api.ts'
import { displayTitle, fileTitle, titlesOf, versionTitle } from './title.ts'

const version = (documentTextId: string | null, fileName: string): VersionView => ({
  id: `v-${fileName}`,
  fileName,
  kind: 'pdf',
  createdAt: '',
  selected: true,
  documentTextId,
  pagesWithoutText: [],
  import: {
    status: 'durchsuchbar',
    step: 'indexieren',
    done: 1,
    total: 1,
    error: null,
    retryable: false,
  },
})

it('nimmt Laufnummer und Unterstriche der Ablage aus dem Titel', () => {
  expect(displayTitle('03_Vorstandsbeschluss_BR-041')).toBe('Vorstandsbeschluss BR-041')
  expect(displayTitle('Bericht__2026_')).toBe('Bericht 2026')
})

it('lässt Titel ohne Unterstriche und reine Nummern stehen', () => {
  expect(displayTitle('12 Monate Laufzeit')).toBe('12 Monate Laufzeit')
  expect(displayTitle('2026_Bericht')).toBe('2026 Bericht')
  expect(displayTitle('12_')).toBe('12')
  expect(displayTitle('___')).toBe('___')
})

it('schneidet nur die letzte Endung ab', () => {
  expect(fileTitle('10_Preisrichtlinie_v2.0.pdf')).toBe('10_Preisrichtlinie_v2.0')
  expect(fileTitle('.notiz')).toBe('.notiz')
  expect(versionTitle({ fileName: '10_Preisrichtlinie_v2.0.pdf' })).toBe('Preisrichtlinie v2.0')
})

it('nennt zu einer Stelle die Fassung, aus der sie stammt', () => {
  const title = '02_Preisrichtlinie_v1.0'
  const source: SourceView = {
    id: 's',
    title,
    suggestion: null,
    versions: [
      version(null, '11_Preisrichtlinie_v3.0.pdf'),
      version('neu', '10_Preisrichtlinie_v2.0.pdf'),
      version('alt', '02_Preisrichtlinie_v1.0.pdf'),
    ],
  }
  const titleOf = titlesOf([source])
  expect(titleOf({ documentTextId: 'neu', title })).toBe('Preisrichtlinie v2.0')
  expect(titleOf({ documentTextId: 'alt', title })).toBe('Preisrichtlinie v1.0')
})

it('behält bei gelöschten Quellen den mitgelieferten Titel', () => {
  const titleOf = titlesOf([])
  expect(titleOf({ documentTextId: null, title: '02_Alt' })).toBe('Alt')
  expect(titleOf({ documentTextId: 'weg', title: '02_Alt' })).toBe('Alt')
})
