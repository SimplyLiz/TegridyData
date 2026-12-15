import { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vitest'
import { indexText, matchQuery, stem, TOKENIZE } from './keywords.ts'

const db = new DatabaseSync(':memory:')
db.exec(`CREATE VIRTUAL TABLE p USING fts5(text, tokenize = '${TOKENIZE}')`)
afterAll(() => db.close())

function hits(text: string, question: string): boolean {
  const query = matchQuery(question)
  if (query === null) return false
  db.exec('DELETE FROM p')
  db.prepare('INSERT INTO p(text) VALUES (?)').run(indexText(text))
  return db.prepare('SELECT rowid FROM p WHERE p MATCH ?').all(query).length > 0
}

describe('stem', () => {
  // Beim Schreiben gegen den ganzen Prüfwortschatz von Snowball verglichen (35.053 Wörter). Anders nur
  // 18 Formen mit Apostroph, dort trennt `groups` schon vorher.
  it.each([
    ['aufeinanderfolgenden', 'aufeinanderfolg'],
    ['häuser', 'haus'],
    ['haeuser', 'haus'],
    ['bauer', 'bau'],
    ['quelle', 'quell'],
    ['ergebnisse', 'ergebnis'],
    ['systemen', 'system'],
    ['vertreterinnen', 'vertret'],
    ['möglichkeiten', 'moglich'],
    ['straße', 'strass'],
    ['ei', 'ei'],
  ])('%s → %s', (word, expected) => {
    expect(stem(word)).toBe(expected)
  })
})

describe('Treffer in FTS5', () => {
  it.each([
    ['Die Lamellen sind zu reinigen.', 'Reinigung der Lamelle'],
    ['Artikel 4711-021', '4711-021'],
    ['Kühlzelle KZ-12', 'KZ12'],
    ['Kühlzelle KZ12', 'kz-12'],
    ['Auf dem Display steht E4.', 'Was heißt E4?'],
    ['§ 7 Übertragbarkeit', 'Was steht in §7?'],
    ['§ 7 Übertragbarkeit', 'Was steht in Paragraph 7?'],
    ['Herr Yıldız', 'Yildiz'],
    ['Café', 'cafe'],
    ['Straße', 'STRASSE'],
    ['Büro', 'Buero'],
    ['Büro', 'Büro'],
    ['Kühl­zelle', 'Kühlzelle'],
    ['Eine Pflicht', 'Pﬂicht'],
    ['54 € netto', '54 €'],
  ])('%s ← %s', (text, question) => {
    expect(hits(text, question)).toBe(true)
  })

  it.each([
    ['KZ-13 wiegt 12 kg', 'KZ-12'],
    ['Artikel 4711-120', '4711-021'],
    ['§ 8, siehe Absatz 7', '§ 7'],
    ['Hotelpreise', 'Hotel'], // Komposita kann diese Suche nicht.
  ])('%s trifft nicht bei %s', (text, question) => {
    expect(hits(text, question)).toBe(false)
  })
})

describe('matchQuery', () => {
  it('lässt Stoppwörter weg und nennt jeden Begriff einmal', () => {
    expect(matchQuery('Wie viel kostet die Kühlzelle, und was kosten Kühlzellen?')).toBe(
      '"kost" OR "kuhlzell"',
    )
  })

  it.each(['', '  ', '?!', '"', '🙂👍', 'Was ist das?', '§', '\0'])(
    '%j ergibt null',
    (question) => {
      expect(matchQuery(question)).toBeNull()
    },
  )

  it('erzeugt bei beliebiger Eingabe nie einen Fehler in FTS5', () => {
    const select = db.prepare('SELECT rowid FROM p WHERE p MATCH ?')
    const nasty = fc.constantFrom(
      ...['"', "'", '*', '^', ':', '(', ')', '{', '}', '+', '-', '§', '🙂', '\0', '\ud800', '\n'],
      ...[
        'AND',
        'OR',
        'NOT',
        'NEAR',
        'NEAR(a b, 2)',
        'text:',
        'KZ-12',
        '3.504',
        ' ',
        'Ü',
        'ß',
        '٣',
      ],
    )
    const input = fc.oneof(
      fc.string({ unit: 'binary' }),
      fc.string({ unit: 'grapheme' }),
      fc.array(fc.oneof(nasty, fc.string()), { maxLength: 30 }).map((parts) => parts.join('')),
    )
    fc.assert(
      fc.property(input, (question) => {
        const query = matchQuery(question)
        if (query !== null) select.all(query)
      }),
      { numRuns: 5000 },
    )
  })

  it('verträgt sehr lange Fragen', () => {
    const question = Array.from({ length: 20_000 }, (_, i) => `wort${i}`).join(' ')
    const query = matchQuery(question) as string
    expect(() => db.prepare('SELECT rowid FROM p WHERE p MATCH ?').all(query)).not.toThrow()
  })

  it('findet jeden Text über jedes seiner Wörter wieder', () => {
    const word = fc.stringMatching(/^[a-zäöüß]{3,12}$/)
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 5 }), (words) => {
        for (const w of words)
          if (matchQuery(w) !== null) expect(hits(words.join(' '), w)).toBe(true)
      }),
    )
  })
})
