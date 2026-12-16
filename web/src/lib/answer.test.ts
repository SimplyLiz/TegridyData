import { expect, it } from 'vitest'
import type { AnswerView, CitationView } from '../../../src/shared/api.ts'
import { answerAsText, excerpt, isStatement, numberCitations } from './answer.ts'

const cite = (id: string, start: number, documentTextId: string | null = 't'): CitationView => ({
  id,
  title: 'Beschluss',
  kind: 'txt',
  documentTextId,
  start,
  end: start + 5,
  quoted: 'Zitat',
  page: null,
})

it('nummeriert gleiche Stellen gleich', () => {
  const again = cite('c', 0)
  const answer: AnswerView = {
    id: 'a',
    question: '',
    segments: [
      { text: 'A', citations: [cite('a', 0), cite('b', 9)], invalidCitation: false },
      { text: 'B', citations: [again, cite('d', 9, null)], invalidCitation: false },
    ],
    searchStatus: 'ok',
    status: 'fertig',
    error: null,
    model: 'x',
    revision: 1,
    createdAt: '',
  }
  const { list, numberOf } = numberCitations(answer)
  expect(list.map((entry) => entry.number)).toEqual([1, 2, 3])
  expect(numberOf(again)).toBe(1)
})

it('hält Satzzeichen nicht für Aussagen', () => {
  expect(isStatement(' – ')).toBe(false)
  expect(isStatement('54 €')).toBe(true)
})

it('kopiert Nummern, Belege und das Prüfergebnis mit', () => {
  const answer: AnswerView = {
    id: 'a',
    question: '',
    segments: [
      { text: '| Standard | 62 € |\n', citations: [cite('a', 0)], invalidCitation: false },
      { text: '\nGilt ab Mai.', citations: [], invalidCitation: true },
    ],
    searchStatus: 'ok',
    status: 'unvollstaendig',
    error: null,
    model: 'x',
    revision: 1,
    createdAt: '',
  }
  expect(answerAsText(answer, ({ title }) => `${title} v2`)).toBe(
    '| Standard | 62 € [1] |\n\nGilt ab Mai. [Zitat ungültig]\n\n' +
      'Diese Antwort ist unvollständig.\n\nBelege:\n[1] Beschluss v2: „Zitat“',
  )
})

it('zeigt den Wortlaut ohne Gliederungszeichen', () => {
  const quoted = '## § 2 Umfang\n\n| Tarif | Preis |\n|---|--:|\n| Standard | **62 €** |'
  expect(excerpt({ ...cite('a', 0), kind: 'md', quoted })).toBe(
    '§ 2 Umfang Tarif Preis Standard 62 €',
  )
  expect(excerpt({ ...cite('a', 0), quoted: '# bleibt\nso' })).toBe('# bleibt so')
})
