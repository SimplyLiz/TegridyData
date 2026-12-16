import { expect, it } from 'vitest'
import { loadSplit } from '../../evals/load.ts'
import { contentSimilarity, findPrevious, SAME_CONTENT } from './similar.ts'

const split = loadSplit('dev')
const documents = [...split.documents].map(([path, text]) => ({
  sourceId: path,
  title: (path.split('/').at(-1) ?? '').replace(/\.[^.]+$/, ''),
  text,
}))
const beschluss = documents.find((d) => d.title === 'beschluss-2025-03-18')
if (!beschluss) throw new Error('Testdokument fehlt')

it('schlägt zwischen den verschiedenen Dokumenten der Testfirma nichts vor', () => {
  for (const [i, document] of documents.entries()) {
    expect(findPrevious(document, documents.slice(0, i))).toBeNull()
  }
})

it('erkennt jedes Testdokument mit geänderten Zahlen unter fremdem Namen am Inhalt', () => {
  for (const document of documents) {
    const text = document.text.replace(/\d+/g, (n) => String(Number(n) + 1))
    expect(contentSimilarity(document.text, text)).toBeGreaterThan(SAME_CONTENT)
    expect(findPrevious({ title: 'scan0042', text }, documents)).toEqual({
      sourceId: document.sourceId,
      reason: 'inhalt',
    })
  }
})

it.each([
  ['Preisliste', 'Preisliste v2'],
  ['Preisliste_2026', 'preisliste-2026 (final)'],
  ['Urlaubsordnung', 'Urlaubsordnung Entwurf 3'],
])('erkennt „%s“ und „%s“ am Namen', (old, title) => {
  const candidates = [{ sourceId: 'a', title: old, text: 'ganz anderer Text als vorher' }]
  const added = { title, text: 'nichts davon steht auch dort' }
  expect(findPrevious(added, candidates)).toEqual({ sourceId: 'a', reason: 'name' })
})

it('verlangt bei Serien mit Datum auch ähnlichen Inhalt', () => {
  const added = { title: 'beschluss-2026-01-01', text: 'Ein anderes Thema ohne Überschneidung.' }
  expect(findPrevious(added, [beschluss])).toBeNull()
  expect(findPrevious({ ...added, text: beschluss.text }, [beschluss])?.sourceId).toBe(
    beschluss.sourceId,
  )
})

it.each([
  ['04_Beschluss_AB-124', '03_Beschluss_AB-123', null],
  ['Beschluss AB-123 v2', 'Beschluss AB-123', 'a'],
  ['Beschluss AB-2026', 'Beschluss AB-2025', 'a'],
  ['SCAN0043', 'SCAN0042', 'a'],
  ['Beschluss AB-124', 'Beschluss', 'a'],
])('unterscheidet Aktenzeichen: „%s“ nach „%s“', (title, old, expected) => {
  const candidates = [{ ...beschluss, sourceId: 'a', title: old }]
  expect(findPrevious({ title, text: beschluss.text }, candidates)?.sourceId ?? null).toBe(expected)
})

it('nimmt bei mehreren Kandidaten den ähnlichsten und kommt mit leerem Text zurecht', () => {
  const far = { sourceId: 'fern', title: 'Plan', text: 'etwas völlig anderes steht hier' }
  const near = { ...beschluss, sourceId: 'nah', title: 'Plan' }
  expect(findPrevious({ title: 'Plan', text: beschluss.text }, [far, near])?.sourceId).toBe('nah')
  expect(findPrevious({ title: '', text: '' }, [{ sourceId: 'x', title: '', text: '' }])).toBeNull()
})
