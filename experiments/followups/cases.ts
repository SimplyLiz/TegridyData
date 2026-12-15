/** Gespräch, dessen letzte Frage dieselben Belege braucht wie der Entwicklungsfall `caseId`. */
export interface FollowUp {
  caseId: string
  kind: 'verweis' | 'themenwechsel' | 'eigenständig'
  history: { question: string; answer: string }[]
  question: string
}

const turn = (question: string, answer: string) => ({ question, answer })

export const FOLLOW_UPS: FollowUp[] = [
  {
    caseId: 'homeoffice-erreichbarkeit-linz',
    kind: 'verweis',
    history: [
      turn(
        'Wann muss ich in Kassel im Homeoffice telefonisch erreichbar sein?',
        'In Kassel gelten im Homeoffice feste Zeiten, zu denen du erreichbar sein musst.',
      ),
    ],
    question: 'Und in Linz?',
  },
  {
    caseId: 'homeoffice-eintragen',
    kind: 'verweis',
    history: [
      turn(
        'Wie viele Tage Homeoffice sind pro Woche erlaubt?',
        'Die Unterlagen nennen zwei verschiedene Werte und widersprechen sich.',
      ),
    ],
    question: 'Bis wann muss ich die eintragen?',
  },
  {
    caseId: 'homeoffice-monitor',
    kind: 'verweis',
    history: [
      turn(
        'Bekomme ich für zu Hause einen Laptop von der Firma?',
        'Ja, die IT stellt ein Notebook bereit.',
      ),
    ],
    question: 'Und einen zweiten Bildschirm dazu?',
  },
  {
    caseId: 'preise-neukunde',
    kind: 'verweis',
    history: [
      turn(
        'Was kostet Norvelt Monitor regulär im Monat?',
        'Der Standardpreis beträgt 62 € netto je Kühlstelle und Monat.',
      ),
    ],
    question: 'Und für Neukunden?',
  },
  {
    caseId: 'preise-mengenrabatt',
    kind: 'verweis',
    history: [
      turn(
        'Was kostet Norvelt Monitor regulär im Monat?',
        'Der Standardpreis beträgt 62 € netto je Kühlstelle und Monat.',
      ),
      turn('Und für Neukunden?', 'Neukunden zahlen in den ersten zwölf Monaten 49 € netto.'),
    ],
    question: 'Wird es billiger, wenn er 25 davon hat?',
  },
  {
    caseId: 'preise-mindestlaufzeit',
    kind: 'verweis',
    history: [
      turn('Was kostet die Einrichtung von Norvelt Monitor?', 'Einmalig 180 € netto je Standort.'),
    ],
    question: 'Wie lange ist man daran gebunden?',
  },
  {
    caseId: 'produkt-verfluessiger',
    kind: 'verweis',
    history: [
      turn(
        'Welches Kältemittel steckt in der KZ-12?',
        'Die KZ-12 ist mit R290 gefüllt, also Propan.',
      ),
    ],
    question: 'Wie oft muss man da den Verflüssiger reinigen?',
  },
  {
    caseId: 'produkt-stromverbrauch',
    kind: 'verweis',
    history: [
      turn('Wie laut ist die KZ-12?', 'Das steht nicht in den Unterlagen.'),
      turn('Und was für ein Kältemittel hat sie?', 'R290, also Propan.'),
    ],
    question: 'Was braucht sie an Strom?',
  },
  {
    caseId: 'produkt-anzugsmoment',
    kind: 'verweis',
    history: [
      turn(
        'Mit welchem Drehmoment ziehe ich die Wandpaneele der KZ-12 an?',
        'Das Drehmoment für die Wandpaneele steht in der Wartungsanleitung.',
      ),
    ],
    question: 'Und die an der Decke?',
  },
  {
    caseId: 'reise-hotel-teilabloesung',
    kind: 'verweis',
    history: [
      turn(
        'Welche Bahnklasse darf ich auf Dienstreisen buchen?',
        'Die Reisekostenrichtlinie nennt die 2. Klasse.',
      ),
    ],
    question: 'Und wie teuer darf dort das Zimmer sein, in Hamburg und in Leipzig?',
  },
  {
    caseId: 'reise-eigenes-auto',
    kind: 'verweis',
    history: [
      turn(
        'Wie viel Zeit habe ich, um eine Dienstreise abzurechnen?',
        'Die Unterlagen nennen zwei verschiedene Fristen.',
      ),
    ],
    question: 'Was kriege ich, wenn ich mit dem eigenen Wagen fahre, und wer muss das erlauben?',
  },
  {
    caseId: 'service-express',
    kind: 'verweis',
    history: [
      turn(
        'Bis wann muss ich ein Lagerteil bestellen, damit es heute noch rausgeht?',
        'Bis 14 Uhr. Der Aushang mit 12 Uhr ist überholt.',
      ),
    ],
    question: 'Und wenn es schon morgen da sein soll, was kostet das extra?',
  },
  {
    caseId: 'service-premium-sonntag',
    kind: 'verweis',
    history: [
      turn(
        'Wie schnell muss bei einem Premium-Kunden ein Techniker vor Ort sein?',
        'Dazu gibt es zwei widersprüchliche Angaben.',
      ),
    ],
    question: 'Wo ruft der am Sonntag an, und zahlt er dann mehr?',
  },
  {
    caseId: 'urlaub-krank',
    kind: 'verweis',
    history: [
      turn('Wie viele Urlaubstage habe ich 2026 in Kassel?', 'Für 2026 sind es 30 Arbeitstage.'),
    ],
    question: 'Sind die weg, wenn ich währenddessen krank werde?',
  },
  {
    caseId: 'urlaub-uebertragung',
    kind: 'verweis',
    history: [
      turn('Wie viele Urlaubstage habe ich 2026 in Kassel?', 'Für 2026 sind es 30 Arbeitstage.'),
    ],
    question: 'Kann ich welche davon mit ins nächste Jahr nehmen?',
  },
  {
    caseId: 'produkt-fehler-e4',
    kind: 'themenwechsel',
    history: [
      turn('Wie viele Urlaubstage habe ich 2026 in Kassel?', 'Für 2026 sind es 30 Arbeitstage.'),
    ],
    question: 'Was bedeutet E4 auf der Anzeige der Kühlzelle?',
  },
  {
    caseId: 'reise-hotel-besucher',
    kind: 'themenwechsel',
    history: [turn('Wie laut ist die KZ-12?', 'Das steht nicht in den Unterlagen.')],
    question: 'Was kostet ein Einzelzimmer im Hotel Fuldablick?',
  },
  {
    caseId: 'urlaub-wartezeit',
    kind: 'themenwechsel',
    history: [
      turn(
        'Was kostet Norvelt Monitor regulär im Monat?',
        'Der Standardpreis beträgt 62 € netto je Kühlstelle und Monat.',
      ),
    ],
    question: 'Ab wann habe ich Anspruch auf den vollen Jahresurlaub?',
  },
  {
    caseId: 'produkt-kaeltemittel',
    kind: 'eigenständig',
    history: [turn('Wie laut ist die KZ-12?', 'Das steht nicht in den Unterlagen.')],
    question: 'Welches Kältemittel hat die KZ-12?',
  },
  {
    caseId: 'produkt-dichtung-temperatur',
    kind: 'eigenständig',
    history: [
      turn(
        'Welche Umgebungstemperatur verträgt die KZ-12?',
        'Datenblatt und Wartungsanleitung widersprechen sich.',
      ),
    ],
    question: 'Welche Temperaturen hält die Türdichtung DP-30 aus?',
  },
]
