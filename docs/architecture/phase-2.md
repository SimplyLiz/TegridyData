# Phase 2: Was dazukommt

Stand: 2026-12-15. Ergänzt `phase-1.md`, alles dort gilt weiter.

## Dateitypen
- `md`: Text bleibt Zeichen für Zeichen das Original (wie `txt`), die Anzeige gestaltet nur Überschriften.
- `docx`: Der Extractor erzeugt Text mit `#`-Überschriften, Absätze durch Leerzeile getrennt, Tabellenzeilen als `| a | b |`. Dieser Text ist der Dokumenttext, auf den Zitate zeigen. Läuft wie PDF im eigenen Thread.

## Suche
- Die 10 besten Vektortreffer bleiben immer erhalten, bis zu 3 fehlende Stichworttreffer (FTS5, deutsche Wortstämme) kommen dahinter. Begründung und Messung: `docs/decisions/0002-stichwortsuche.md`.
- Nennt die Frage eine Abschnittsnummer („§ 7“, „4.1.3“, „Punkt 13“), steht dieser Abschnitt ganz vorn, bis zum nächsten Abschnitt und höchstens 12 Passagen (`src/search/section-numbers.ts`). Gibt es die Nummer mehrmals, teilen sich bis zu 3 Stellen diese Plätze.
- Der Stichwortindex umfasst alle Notebooks. Gefiltert wird bei der Abfrage, die Worthäufigkeiten für bm25 zählen aber über alles.
- Fällt genau ein Weg aus oder fehlen Vektoren, ist der Status `teilweise`, fallen beide aus, `fehler`.

## Vorschlag „neue Fassung“
Wird ein Upload ohne `sourceId` zum ersten Mal durchsuchbar, vergleicht der Server Namen und Inhalt mit den älteren Quellen des Notebooks. Der Vorschlag steht in `SourceView.suggestion`, bis der Nutzer entscheidet. Bis dahin sind es zwei normale Quellen. Annehmen verschiebt die Fassung in die ältere Quelle, deren Titel bleibt.

## Antworten im Chat
`web/src/components/Markdown.tsx` gestaltet Absätze, Überschriften, Listen, Tabellen, Zitate, Code, fett, kursiv und Links. HTML, Bilder und Linkdefinitionen bleiben als Text stehen.

- Alle Stücke einer Antwort werden zusammen geparst. Belege kommen über ihre Quellposition hinter das letzte sichtbare Zeichen ihres Stücks, auch mitten in `**…**` oder einer Tabellenzelle.
- „Mitarbeiter*innen und Kolleg*innen“ wird nicht kursiv. Listennummern bleiben, wie sie im Text stehen.
- Derselbe Renderer zeigt Fundstellen und Dokumentansicht. Was Auszeichnung ist, hängt am Dateityp, den jedes Zitat in `kind` mitführt, auch nach dem Löschen der Quelle:
  - Markdown wird ganz gestaltet.
  - DOCX nur so weit, wie der Import selbst Zeichen setzt: `#` vor Überschriften, `| … |` um Tabellenzeilen, `\#` und `\|`. Sternchen aus dem Dokument bleiben stehen.
  - TXT und PDF bleiben reiner Text.
- Lange Texte parst `parseMarkdown` in Teilen, sonst wächst die Zeit überproportional.

## Entwicklungsmodell auf LisaPC
Nur zum Entwickeln, bis Claude angebunden ist. Ohne `EVERLAST_DEV_MODEL` bleibt es bei `fundstellen`.

```sh
security find-certificate -a -c "Madison Heimnetz CA" -p > ~/.config/madison-ca.pem   # einmalig, Node liest den Schlüsselbund hier nicht
NODE_EXTRA_CA_CERTS=~/.config/madison-ca.pem EVERLAST_DEV_MODEL=qwen4-35b-a3b \
  keymaster exec LISAPC_API_KEY --reason "Everlast lokal" -- pnpm server
```

- `src/answer/openai-compatible.ts` spricht die OpenAI-kompatible Schnittstelle, `LISAPC_URL` ändert die Adresse. Der Modellname muss zum geladenen Profil passen.
- Zitate kommen als `<zitat nr="2">…</zitat>` im Text. `src/answer/quote-tags.ts` sucht sie in den Passagen und gibt immer den Wortlaut der Passage weiter. Toleriert werden nur andere Leerräume und Anführungszeichen. Danach läuft dieselbe Zitatprüfung wie für jedes Modell.
- LisaPC hat einen Slot: Nutzt ihn eine andere Sitzung, wartet die Antwort.
- Messung: `docs/checks/2026-12-15-qwen-zitate.md`.

## Chats
- Ein Notebook hat mindestens einen Chat, Quellen gelten für alle. Verlauf und Folgefragen sehen nur den eigenen Chat.
- Ohne Namen heißt: noch unbenutzt. Davon gibt es je Notebook höchstens einen, „Neuer Chat“ öffnet ihn wieder. Die erste Frage wird der Name.
- Adresse: `/n/<notebook>/c/<chat>`. Eine laufende Antwort liest auch weiter, wenn ein anderer Chat offen ist (`useAnswers`).
- Die Migration macht aus dem bisherigen Verlauf den ersten Chat. Älterer Code öffnet die Datenbank danach nicht mehr.

## Folgefragen
- Gibt es fertige Antworten im selben Chat, macht `AnswerModel.searchQuestion` aus der neuen Frage eine, die ohne Verlauf verständlich ist. Nur die Suche benutzt sie. Gespeichert, angezeigt und beantwortet wird die Frage des Nutzers.
- Das geschieht vor dem Snapshot, damit Vektor- und Stichwortsuche auf demselben Stand laufen.
- Scheitert es oder dauert es länger als 10 Sekunden, sucht die App mit der Frage selbst und schreibt das ins Log. Der Nutzer sieht davon nichts.
- `fundstellen` formuliert nicht um. Claude braucht eine eigene Umsetzung.
- Die Tokens zählen zum Zweck `suche`.
- Messung: `docs/checks/2026-12-15-folgefragen.md`.

## HTTP, neu
| Methode und Pfad | Eingabe | Ergebnis |
|---|---|---|
| `POST /notebooks` | `{ name }`, 1 bis 100 Zeichen | 201 `NotebookView` |
| `PATCH /notebooks/:id` | `{ name }` | `NotebookView` |
| `DELETE /notebooks/:id` | | `NotebookView[]` (die übrigen), 409 beim letzten |
| `POST /sources/:id/suggestion` | `{ accept }` | `NotebookView`, 409 ohne offenen Vorschlag |
