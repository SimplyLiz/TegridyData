# Phase 2: Was dazukommt

Stand: 2026-12-15. Ergänzt `phase-1.md`, alles dort gilt weiter.

## Dateitypen
- `md`: Text bleibt Zeichen für Zeichen das Original (wie `txt`), die Anzeige gestaltet nur Überschriften.
- `docx`: Der Extractor erzeugt Text mit `#`-Überschriften, Absätze durch Leerzeile getrennt, Tabellenzeilen als `| a | b |`. Dieser Text ist der Dokumenttext, auf den Zitate zeigen. Läuft wie PDF im eigenen Thread.

## Suche
- Vektorsuche und Stichwortsuche (FTS5) werden per Reciprocal Rank Fusion gemischt, Gleichstand nach Passagen-ID.
- Den Tokenizer entscheidet `docs/decisions/0002-stichwortsuche.md`.
- Fällt genau ein Weg aus, ist der Status `teilweise`, fallen beide aus, `fehler`.

## Vorschlag „neue Fassung“
Wird ein Upload ohne `sourceId` zum ersten Mal durchsuchbar, vergleicht der Server Namen und Inhalt mit den älteren Quellen des Notebooks. Der Vorschlag steht in `SourceView.suggestion`, bis der Nutzer entscheidet. Bis dahin sind es zwei normale Quellen. Annehmen verschiebt die Fassung in die ältere Quelle, deren Titel bleibt.

## HTTP, neu
| Methode und Pfad | Eingabe | Ergebnis |
|---|---|---|
| `POST /notebooks` | `{ name }`, 1 bis 100 Zeichen | 201 `NotebookView` |
| `PATCH /notebooks/:id` | `{ name }` | `NotebookView` |
| `DELETE /notebooks/:id` | | `NotebookView[]` (die übrigen), 409 beim letzten |
| `POST /sources/:id/suggestion` | `{ accept }` | `NotebookView`, 409 ohne offenen Vorschlag |
