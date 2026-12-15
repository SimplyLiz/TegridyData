/**
 * Selbst geschriebene Proben für das, was in den Entwicklungsfällen kaum vorkommt. Vor dem ersten
 * Lauf festgelegt. Kein Messwert: Der Autor kannte die Verfahren, die Texte sind erfunden.
 */
import type { Split } from '../../evals/load.ts'

const NUMBERS = ['4711-020', '4711-021', '4711-120', '4712-020', '4717-021', '4711-210']
const PARTS = ['Dichtring', 'Dichtring', 'Lagerbuchse', 'Dichtring', 'Dichtring', 'Lagerbuchse']

const DOCUMENTS: Record<string, string> = {
  'proben/teile.md': NUMBERS.map(
    (n, i) =>
      `## Artikel ${n}\n\n${PARTS[i]} für die Umwälzpumpe, Artikelnummer ${n}. Verpackungseinheit ${i + 2} Stück, Lieferung ab Lager.`,
  ).join('\n\n'),
  'proben/satzung.md': [
    [
      '11',
      'Die Mitgliederversammlung wird vom Vorstand mit einer Frist von zwei Wochen einberufen.',
    ],
    [
      '12',
      'Über jede Versammlung wird eine Niederschrift geführt und vom Vorstand unterschrieben.',
    ],
    ['13', 'Der Vorstand besteht aus drei Personen und wird für zwei Jahre gewählt.'],
    ['21', 'Änderungen dieser Satzung brauchen eine Mehrheit von drei Vierteln der Stimmen.'],
  ]
    .map(([n, text]) => `## § ${n}\n\n${text}`)
    .join('\n\n'),
  'proben/kontakte.txt': [
    'Frau Petersen betreut die Kunden im Norden und ist dienstags im Büro.',
    'Frau Pedersen betreut die Kunden im Süden und ist mittwochs im Büro.',
    'Herr Yıldız betreut die Kunden im Westen und ist donnerstags im Büro.',
    'Herr Müller-Lüdenscheidt betreut die Kunden im Osten und ist freitags im Büro.',
  ].join('\n\n'),
  'proben/gebaeude.txt': [
    'Die Brandschutztür im Erdgeschoss wird halbjährlich geprüft, der Prüfbericht liegt beim Hausmeister.',
    'Der Fahrradkeller ist über die Rampe erreichbar. Den Schlüssel gibt der Empfang aus.',
    'Die Aufzugswartung übernimmt eine Fremdfirma an jedem ersten Montag im Quartal.',
    'Im Besprechungsraum hängt ein Beamer. Reservierungen laufen über den Kalender.',
  ].join('\n\n'),
}

/** Gruppe, Frage, Dokument, Stelle im Text, die gefunden werden muss. */
const PROBES: [string, string, string, string][] = [
  [
    'Teilenummer',
    'Wie groß ist die Verpackungseinheit von 4711-021?',
    'teile.md',
    'Artikelnummer 4711-021',
  ],
  ['Teilenummer', 'Was ist 4712-020 für ein Teil?', 'teile.md', 'Artikelnummer 4712-020'],
  ['Teilenummer', 'Ist Artikel 4711 210 ab Lager lieferbar?', 'teile.md', 'Artikelnummer 4711-210'],
  ['Paragraf', 'Was steht in § 12 der Satzung?', 'satzung.md', 'eine Niederschrift'],
  ['Paragraf', 'Worum geht es in §21?', 'satzung.md', 'drei Vierteln'],
  ['Paragraf', 'Was regelt Paragraph 13?', 'satzung.md', 'aus drei Personen'],
  ['Name', 'Wann ist Frau Pedersen im Büro?', 'kontakte.txt', 'Frau Pedersen'],
  ['Name', 'Welches Gebiet hat Yildiz?', 'kontakte.txt', 'Herr Yıldız'],
  [
    'Name',
    'Welches Gebiet hat Herr Mueller-Luedenscheidt?',
    'kontakte.txt',
    'Herr Müller-Lüdenscheidt',
  ],
  [
    'Kompositum',
    'Wer bewahrt den Bericht über die Prüfung der Tür zum Brandschutz auf?',
    'gebaeude.txt',
    'Die Brandschutztür',
  ],
  ['Kompositum', 'Wann wird der Aufzug gewartet?', 'gebaeude.txt', 'Die Aufzugswartung'],
  ['Kompositum', 'Wo kann ich mein Rad im Keller abstellen?', 'gebaeude.txt', 'Der Fahrradkeller'],
]

/** Entwicklungsdokumente als Umgebung, aber nur die Proben als Fälle. */
export function probeSplit(dev: Split): Split {
  const cases = PROBES.map(([category, question, file, quote], i) => ({
    id: `probe-${i + 1}`,
    category,
    question,
    deselected: [],
    evidence: [{ id: 'stelle', document: `proben/${file}`, quote }],
  }))
  const family = {
    family: 'proben',
    description: 'Selbst geschriebene Proben',
    documents: Object.keys(DOCUMENTS).map((path) => ({ path, title: path, date: null })),
    cases,
  }
  return {
    errors: [],
    documents: new Map([...dev.documents, ...Object.entries(DOCUMENTS)]),
    families: [...dev.families.map((f) => ({ ...f, cases: [] })), family as never],
  }
}
