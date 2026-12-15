export interface Case {
  id: string
  text: string
  question: string
}

const table = [
  '# Preisliste 2026',
  '',
  '| Produkt | Kundengruppe | Preis | Gültig ab |',
  '|---|---|---|---|',
  '| Wartung Basis | Bestandskunden | 54 € | 01.01.2026 |',
  '| Wartung Basis | Neukunden | 49 € | 01.03.2026 |',
  '| Wartung Plus | Bestandskunden | 89 € | 01.01.2026 |',
  '| Wartung Plus | Neukunden | 79 € | 01.03.2026 |',
  '',
  'Alle Preise verstehen sich netto pro Monat.',
].join('\n')

/** Die Sonderzeichen stehen vor der gefragten Stelle, damit sich die Zählweisen unterscheiden. */
export const CASES: Case[] = [
  {
    id: 'ascii',
    text: 'The meeting took place on Monday. All members were present. The standard price is 54 EUR per month. The next meeting is in May.',
    question: 'Wie hoch ist der Standardpreis?',
  },
  {
    id: 'umlaute',
    text: 'Die Geschäftsführung tagte in Österreich. Größere Änderungen wurden ausführlich erörtert. Der Standardpreis beträgt künftig 54 € pro Monat. Nächste Sitzung ist im März.',
    question: 'Wie hoch ist der Standardpreis?',
  },
  {
    id: 'emoji',
    text: 'Protokoll 🎉🚀 vom Montag. Das Team 👩‍👩‍👧‍👦 war vollständig 👍🏽. Der Standardpreis beträgt 54 € pro Monat ✅. Nächste Sitzung ist im Mai 📅.',
    question: 'Wie hoch ist der Standardpreis?',
  },
  {
    id: 'kombinierend',
    text: 'Die Geschäftsführung tagte in Österreich. Größere Änderungen wurden erörtert. Der Standardpreis beträgt künftig 54 € für Bestandskunden. Nächste Sitzung ist im März.'.normalize(
      'NFD',
    ),
    question: 'Wie hoch ist der Standardpreis?',
  },
  {
    id: 'umbrueche',
    text: '  Protokoll 🎉\r\n\r\nDer Beschluss wurde\r\neinstimmig gefasst.\r\n\r\n\tDer Standardpreis beträgt\r\n54 €  pro Monat.\r\n\r\nEnde.\r\n',
    question: 'Wie hoch ist der Standardpreis?',
  },
  {
    id: 'tabelle-markdown',
    text: table,
    question: 'Was kostet Wartung Plus für Neukunden, und ab wann gilt der Preis?',
  },
  {
    id: 'tabelle-pdf',
    text: 'Preisliste 2026\nProdukt         Kundengruppe     Preis   Gültig ab\nWartung Basis   Bestandskunden   54 €    01.01.2026\nWartung Basis   Neukunden        49 €    01.03.2026\nWartung Plus    Bestandskunden   89 €    01.01.2026\nWartung Plus    Neukunden        79 €    01.03.2026\nAlle Preise verstehen sich netto pro Monat.',
    question: 'Was kostet Wartung Plus für Neukunden, und ab wann gilt der Preis?',
  },
]
