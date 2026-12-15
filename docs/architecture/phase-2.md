# Phase 2: Was dazukommt

Stand: 2026-12-15. Ergänzt `phase-1.md`, alles dort gilt weiter.

## Dateitypen
- `md`: Text bleibt Zeichen für Zeichen das Original (wie `txt`), die Anzeige gestaltet nur Überschriften.
- `docx`: Der Extractor erzeugt Text mit `#`-Überschriften, Absätze durch Leerzeile getrennt, Tabellenzeilen als `| a | b |`. Dieser Text ist der Dokumenttext, auf den Zitate zeigen. Läuft wie PDF im eigenen Thread.

## Suche
- Die 10 besten Vektortreffer bleiben immer erhalten, bis zu 3 fehlende Stichworttreffer (FTS5, deutsche Wortstämme) kommen dahinter. Begründung und Messung: `docs/decisions/0002-stichwortsuche.md`.
- Der Stichwortindex umfasst alle Notebooks. Gefiltert wird bei der Abfrage, die Worthäufigkeiten für bm25 zählen aber über alles.
- Fällt genau ein Weg aus oder fehlen Vektoren, ist der Status `teilweise`, fallen beide aus, `fehler`.

## Vorschlag „neue Fassung“
Wird ein Upload ohne `sourceId` zum ersten Mal durchsuchbar, vergleicht der Server Namen und Inhalt mit den älteren Quellen des Notebooks. Der Vorschlag steht in `SourceView.suggestion`, bis der Nutzer entscheidet. Bis dahin sind es zwei normale Quellen. Annehmen verschiebt die Fassung in die ältere Quelle, deren Titel bleibt.

## Antworten im Chat
`web/src/components/Markdown.tsx` gestaltet Absätze, Überschriften, Listen, Tabellen, Zitate, Code, fett, kursiv und Links. HTML, Bilder und Linkdefinitionen bleiben als Text stehen.

- Alle Stücke einer Antwort werden zusammen geparst. Belege kommen über ihre Quellposition hinter das letzte sichtbare Zeichen ihres Stücks, auch mitten in `**…**` oder einer Tabellenzelle.
- „Mitarbeiter*innen und Kolleg*innen“ wird nicht kursiv. Listennummern bleiben, wie sie im Text stehen.
- PDF-Fundstellen und die Dokumentansicht zeigen weiter den reinen Text.

## HTTP, neu
| Methode und Pfad | Eingabe | Ergebnis |
|---|---|---|
| `POST /notebooks` | `{ name }`, 1 bis 100 Zeichen | 201 `NotebookView` |
| `PATCH /notebooks/:id` | `{ name }` | `NotebookView` |
| `DELETE /notebooks/:id` | | `NotebookView[]` (die übrigen), 409 beim letzten |
| `POST /sources/:id/suggestion` | `{ accept }` | `NotebookView`, 409 ohne offenen Vorschlag |
