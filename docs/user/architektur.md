# Architektur

[← README](../../README.md)

Ein Node-Prozess, eine SQLite-Datei, ein Ordner mit Originalen. Für einen Nutzer und einige tausend Passagen genügt das, und es bleibt leicht zu betreiben.

## Module

| Pfad | Aufgabe |
|---|---|
| `web/` | React-Oberfläche, kennt vom Server nur den Vertrag in `src/shared/` |
| `src/server/` | HTTP, Anmeldung, gestreamte Antworten, Start |
| `src/import/` | Importschritte und Warteschlange |
| `src/extract/`, `src/passages/` | Dateien lesen und in Passagen zerlegen |
| `src/embeddings/`, `src/search/` | Vektoren und Suche |
| `src/answer/`, `src/citations/` | Antwortmodelle, Ablauf einer Frage, Zitatprüfung |
| `src/model/`, `src/claims/` | strukturierte Modellausgaben, Aussagen und ihr Zustand, im Bau |
| `src/admin/` | verschlüsselte API-Schlüssel, Verbrauch, Kosten |
| `src/store/` | Datenbankschema, Migrationen, SQL |
| `evals/`, `experiments/` | Testfälle und Messungen |

## Modelle austauschen
- **`AnswerModel`** bekommt Frage, Verlauf und Passagen und liefert Text und Zitate. Umgesetzt sind ein OpenAI-kompatibles Modell und die Anzeige reiner Fundstellen. Claude wird eine dritte Umsetzung.
- **`Embedder`** macht aus Text Vektoren. Umgesetzt sind Ollama und OpenAI.

Vektoren sind mit ihrem Modellnamen gespeichert und werden nie über Modelle hinweg verglichen. In den Tests ersetzen Attrappen die Modelle.

## Wichtige Entscheidungen

| Entscheidung | Grund |
|---|---|
| SQLite statt Vektordatenbank | Ein exakter Vergleich im Prozess reicht für diese Größe |
| Eigene Textpositionen | Claude nennt bei PDFs nur Seitenzahlen. Für die markierte Stelle braucht es Zeichenpositionen |
| Unveränderlicher Dokumenttext | Alte Zitate zeigen auch nach einem Parserwechsel auf die richtige Stelle |
| Zustand berechnen statt speichern | Wird eine Quelle abgewählt, ergibt sich der neue Stand von selbst |
| Kein LangChain | Wenige, klar begrenzte Modellaufrufe brauchen kein Framework |
| Kein Agent, keine Graphdatenbank | Für diese Aufgabe nicht nötig |

Ausführlich begründet: [Embeddings](../decisions/0001-embeddings.md), [Stichwortsuche](../decisions/0002-stichwortsuche.md).

## Sicherheit
- **Anmeldung:** Passwort als scrypt-Hash, Cookie mit `HttpOnly`, `SameSite=Strict` und `Secure`, höchstens 5 Fehlversuche je Adresse in 15 Minuten
- **API-Schlüssel:** mit AES-256-GCM verschlüsselt. Die Oberfläche zeigt nur die letzten vier Zeichen
- **Dateien:** Typ am Inhalt geprüft, Größe begrenzt, PDF und DOCX im eigenen Thread gelesen
- **Anweisungen in Dokumenten:** Das Modell hat keine Werkzeuge, und seine Ausgabe wird nie als HTML ausgeführt. Falsche Aussagen verhindert das nicht, deshalb gehören solche Angriffe zu den Testfällen

Noch nicht umgesetzt: ein Tageslimit für API-Kosten. Nutzerkonten sind für den Prototyp nicht vorgesehen.

## Für Entwickler
Die technischen Verträge samt HTTP-Routen stehen in [`docs/architecture/`](../architecture/), der vollständige Plan in [`docs/plans/`](../plans/2026-12-15-plan.md).
