# Phase 1: Aufbau

Stand: 2026-12-15. Ergänzt Abschnitt 4 des Plans um das, was der Code festlegt.

## Module
| Pfad | Aufgabe |
|---|---|
| `src/shared/api.ts` | Vertrag zwischen Server und Oberfläche, nur Typen |
| `src/extract/` | Bytes → Text, Seiten, Rechtecke. Ein `Extractor` je Dateityp |
| `src/passages/`, `src/embeddings/`, `src/citations/` | aus Phase 0 |
| `src/store/` | SQLite: Schema, Migrationen, alle SQL-Anweisungen |
| `src/import/` | Importschritte und Warteschlange |
| `src/search/` | exakte Vektorsuche |
| `src/answer/` | `AnswerModel`, Ablauf einer Frage, Zitatprüfung |
| `src/server/` | HTTP, Login, SSE, Start |
| `web/` | React-Oberfläche, kennt vom Server nur `src/shared/api.ts` |
| `e2e/` | Playwright |

## Festlegungen
- **SQLite über `node:sqlite`.** Keine native Abhängigkeit, FTS5 samt Trigramm ist enthalten. WAL, Fremdschlüssel an.
- **Node führt TypeScript direkt aus.** Nur die Oberfläche wird gebaut (`web/dist`), der Server liefert sie aus.
- **Positionen sind überall UTF-16-Einheiten**, halboffen, bezogen auf `document_text.text`. Ob die Claude-API gleich zählt, klärt Versuch 1. Eine Umrechnung gehört dann in den Claude-Adapter, nirgends sonst hin.
- **Antworten ohne Claude:** Bis zur Freigabe läuft das Modell `fundstellen`. Es gibt die besten Passagen wörtlich mit Zitat aus und formuliert nichts. Die Oberfläche kennzeichnet das.
- **Embeddings:** lokal bge-m3. Ein Vektor gilt nur zusammen mit seinem Modellnamen, die Suche vergleicht nie über Modelle hinweg.
- **Auswahl:** Eine neue Fassung wird nach Schritt 4 in einer Transaktion ausgewählt, die vorige derselben Quelle abgewählt. Wer danach von Hand wählt, darf mehrere Fassungen wählen.
- **PDFs werden in einem eigenen Thread gelesen** (`src/extract/isolated.ts`), begrenzt auf 60 s und 512 MB. Fremde Dateien blockieren den Server nicht.
- **Passagen** haben höchstens 2400 Zeichen. Absätze bis dahin bleiben ganz.
- **Revision** steigt bei jeder Änderung an Quellen oder Auswahl.

## HTTP
Alles unter `/api`, außer Login und Session nur mit gültigem Cookie. Fehler sind `ApiError`.

| Methode und Pfad | Eingabe | Ergebnis |
|---|---|---|
| `GET /session` | | `SessionView` |
| `POST /login` | `{ password }` | 200 `SessionView`, 401, 429 |
| `POST /logout` | | `SessionView` |
| `GET /notebooks` | | `NotebookView[]`, beim ersten Start existiert eins |
| `GET /notebooks/:id` | | `NotebookView`, wird während eines Imports abgefragt |
| `POST /notebooks/:id/sources` | multipart `file`, optional `sourceId` für eine neue Fassung | 202 `NotebookView`, 409 bei identischem Inhalt, 413, 415 |
| `POST /versions/:id/retry` | | 202 `NotebookView` |
| `PATCH /versions/:id` | `{ selected }` | `NotebookView` |
| `DELETE /sources/:id` | | `NotebookView` |
| `GET /versions/:id/original` | | Originaldatei |
| `GET /texts/:id` | | `DocumentTextView` |
| `GET /notebooks/:id/answers` | | `AnswerView[]`, älteste zuerst |
| `POST /notebooks/:id/questions` | `{ question }` | SSE aus `AnswerStreamEvent` |
