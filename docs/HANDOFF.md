# Handoff: Baustart

Stand: 2026-12-15 · Nächster Schritt: Phase 0

## Lage
- Maßgeblich ist `docs/plans/2026-12-15-plan.md`. Zwei externe Reviews sind eingearbeitet. Keine weitere Planungsrunde, nur noch konkrete Fehler beheben.
- Es gibt noch keinen Code und kein Git-Repo.
- Gegen die Citations-Doku geprüft: Klartext liefert Zeichenpositionen (Start ab 0, Ende exklusiv), PDF nur Seiten. Citations und strukturierte Ausgaben zusammen ergeben einen 400-Fehler. In einer Anfrage müssen Citations für alle Dokumente an oder für alle aus sein.
- Nicht dokumentiert und deshalb zu testen: die Zähleinheit der Positionen (UTF-16 oder Codepoints) und die Satzzerlegung bei Tabellen.

## Phase 0, in dieser Reihenfolge
1. `git init`, Plan und Handoff committen. TypeScript-Gerüst, Tests, CI ohne API-Schlüssel. Versionen vorher gegen die aktuelle Doku prüfen.
2. **Versuch 1, Zeichenpositionen:** kleines Skript, echte API, Texte mit Umlauten, Emojis, kombinierenden Zeichen und einer Tabelle. Prüfen, ob `text.slice(start, end) === cited_text`. Ergebnis nach `docs/decisions/`.
3. Testdokumente der fiktiven Firma und die 60 Fälle mit Sollantworten und Belegstellen, getrennt nach Dokumentfamilien. Die 20 zurückgehaltenen Fälle liegen in einem eigenen Ordner und werden beim Entwickeln nicht geöffnet.
4. **Versuch 2, Embeddings:** bge-m3 lokal gegen einen gehosteten Dienst, gemessen am Recall auf den Entwicklungsfällen und am RAM-Bedarf. Daraus folgt die Servergröße.

Fertig, wenn beide Versuche entschieden und dokumentiert sind. Danach Phase 1.

## Leicht zu übersehen
- Die Zustandsfunktion ist ein reines Modul ohne Datenbank und ohne Modellaufruf. Die Szenarientabelle in 5.3 ist ihre Testliste.
- Phase 2 muss ohne Schritt 5 und 6 vollständig funktionieren. Eine neue Fassung wird deshalb nach Schritt 4 aktiv.
- Übernommene Aussagen brauchen neue Quellenpositionen.
- Zitate zeigen auf einen unveränderlichen extrahierten Text (`document_text`), auch nach einem Parserwechsel.

## Braucht Lisa
- **Vor Versuch 1:** Freigabe für kostenpflichtige API-Aufrufe und ein Budget. Der Schlüssel kommt über Keymaster, nie in Chat oder Datei.
- **Vor Versuch 2:** Darf ein gehosteter Embedding-Dienst getestet werden, und welcher?
- **Vor dem Deployment:** Server und Domain.
- **Vor der Abgabe:** Name (Vorschlag aus dem Review: „Axiom“) und Rechte am Ergebnis.
- Push und PRs nur nach Rückfrage.

## Bewusst nicht bauen
Graphdatenbank, Hypergraph, Agenten, Gegenbeweissuche als eigene Schleife, History-Ansicht, MCP, Modellrouter.
