# Axiom

**Fragen an die eigenen Dokumente stellen und jede Antwort im Original nachprüfen.**

Axiom ist ein Notebook für Unternehmenswissen, im Grundprinzip wie NotebookLM: Dokumente hochladen, fragen, Antworten mit Quellen bekommen. Ein Klick auf einen Beleg öffnet das Original und markiert die zitierte Stelle.

Dazu kommt ein Problem, an dem übliche Dokumentensuche scheitert: **Unternehmenswissen widerspricht sich.** Ein Beschluss nennt 54 €, ein späterer 62 €, und keiner sagt, ob er den anderen ersetzt. Axiom soll dann keinen Preis raten. Es soll den Widerspruch zeigen, sagen, was zur Klärung fehlt, und umdenken, sobald ein Dokument die Frage klärt.

![Axiom: links die Quellen, in der Mitte die Frage mit Beleg, rechts das Original mit der markierten Stelle](docs/user/bilder/app.png)

*Echter Lauf mit Testdokumenten der fiktiven Firma Norvelt, hier ohne Sprachmodell: Axiom zeigt dann wörtliche Fundstellen.*

## Stand

Prototyp in Entwicklung, Stand 15. Dezember 2026.

| Bereich | Stand |
|---|---|
| PDF, DOCX, Markdown und TXT importieren, mehrere Fassungen je Quelle | läuft |
| Suche nach Bedeutung, Stichwörtern und Abschnittsnummern | läuft |
| Belege mit Sprung zur markierten Stelle im Original | läuft |
| Notebooks, mehrere Chats, Folgefragen | läuft, Folgefragen brauchen ein Sprachmodell |
| Formulierte Antworten mit lokalem Qwen4 | läuft, zum Entwickeln |
| Embeddings lokal (bge-m3) oder über OpenAI | beides gebaut, gemessen nur bge-m3 |
| Antworten mit Claude | geplant, noch nicht angebunden |
| Widersprüche, Ablösungen und Wissens-Diff | im Bau, in der App noch nicht sichtbar |
| Öffentliche Demo | geplant |

## Was Axiom ausmacht

- **Belege werden geprüft, nicht geglaubt.** Der Code vergleicht jedes Zitat Zeichen für Zeichen mit dem Original. Passt es nicht, erscheint es nicht als Beleg.
- **Ein Ausfall ist kein „nichts gefunden“.** Fällt ein Suchweg aus, sagt die App das.
- **Neuer heißt nicht gültig.** Ein Dokument löst ein anderes nur mit wörtlicher Belegstelle ab, oder weil der Nutzer es entscheidet.
- **Keine erfundenen Konfidenzwerte.** Der Wissenszustand wird aus Belegen und Entscheidungen berechnet.
- **Nur Dokumente sind Quellen.** Antworten des Modells werden nie zu Wissen.

## So funktioniert es

```mermaid
flowchart LR
  D[Dokument] --> T[Text mit Positionen] --> P[Passagen] --> I[(Vektoren und<br/>Stichwörter)]
  F[Frage] --> S[Suche] --> M[Sprachmodell] --> Z[Zitatprüfung] --> A[Antwort mit Belegen]
  I --> S
  P -. im Bau .-> W[Aussagen und<br/>Widersprüche]
  W -. im Bau .-> M
```

Alles ist in TypeScript geschrieben: React im Browser, ein schlanker Node-Server, SQLite als einzige Datenbank. Mehr dazu: [Funktionsweise](docs/user/funktionsweise.md) und [Architektur](docs/user/architektur.md).

## Lokal entwickelt, für die Cloud vorbereitet

Entwickelt und gemessen haben wir auf eigener Hardware, ohne API-Kosten:

| Aufgabe | Lokal | Geplant für den Prototyp |
|---|---|---|
| Antworten | Qwen4-35B-A3B, 4 Bit, auf einem Linux-PC mit RTX 3070 (8 GB) und 32 GB RAM | Claude Opus 5.5 |
| Embeddings | bge-m3 über Ollama auf einem Mac (M4 Pro, 24 GB) | OpenAI `text-embedding-3` |

Sprachmodell und Embeddings stecken jeweils hinter einer kleinen Schnittstelle. Suche, Zitatprüfung und Oberfläche bleiben beim Wechsel gleich. Damit sind beide Wege vorgesehen: ganz auf eigener Hardware oder mit API-Schlüsseln. Für Messwerte gilt das nicht, sie müssen je Modell neu erhoben werden.

## Messwerte

40 Entwicklungsfälle, ein Lauf mit Qwen4. Verglichen wird, ob das Modell **alle Dokumente** bekommt oder nur, was die **Suche von Axiom** findet.

| | Alle Dokumente | Suche von Axiom |
|---|---|---|
| Alle erwarteten Fakten genannt | 32 von 36 | **36 von 36** |
| Erwartete Belegstellen zitiert | 69 von 76 | **71 von 76** |
| Ungültige Zitate | 0 von 140 | 0 von 141 |
| Eingabetokens | 462.422 | **84.375** |
| Antwortdauer, Median | 8,9 s | **4,9 s** |
| Falsche Widersprüche gemeldet* | **0 von 28** | 2 von 28 |

\* *Bewertet von Qwen4 selbst, also kein unabhängiges Urteil. Alle anderen Zeilen misst Code.*

**Was das zeigt:** Die Suche kommt mit 18 % der Eingabetokens aus, ohne dass Fakten fehlen. **Was es nicht zeigt:** dass die Antworten insgesamt besser sind. Dafür ist ein Lauf über 40 Fälle zu wenig. Außerdem entstand der Prompt an denselben Fällen, und für Claude gelten die Zahlen nicht. 20 weitere Fälle bleiben bis zur Schlussmessung unter Verschluss.

Alle Ergebnisse, auch die schlechten: [Tests und Messwerte](docs/user/messwerte.md).

## Schnellstart

Voraussetzungen: Node 24, pnpm und [Ollama](https://ollama.com).

```sh
ollama pull bge-m3
pnpm install
pnpm web:build

touch .env && chmod 600 .env
printf 'EVERLAST_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env   # fragt nach einem Passwort
printf 'EVERLAST_INSECURE_COOKIE=1\n' >> .env                              # nur lokal, ohne HTTPS

node --env-file=.env src/server/main.ts
```

Dann <http://127.0.0.1:4173> öffnen. Beispieldokumente liegen in `evals/documents/`. Ohne Sprachmodell zeigt Axiom wörtliche Fundstellen. Wie formulierte Antworten und OpenAI-Embeddings dazukommen, steht unter [Einrichtung](docs/user/einrichtung.md).

## Dokumentation

| Seite | Inhalt |
|---|---|
| [Einrichtung](docs/user/einrichtung.md) | Installation, Modelle, alle Einstellungen, Betrieb |
| [Bedienung](docs/user/bedienung.md) | Quellen, Fragen, Belege, Fassungen |
| [Funktionsweise](docs/user/funktionsweise.md) | Der Weg vom Dokument zur belegten Antwort |
| [Architektur](docs/user/architektur.md) | Module, Datenhaltung, Entscheidungen, Sicherheit |
| [Tests und Messwerte](docs/user/messwerte.md) | Was geprüft ist, Ergebnisse, Grenzen, Wiederholung |
| [Forschungsfrage](docs/user/forschung.md) | Was wir nach dem Prototyp untersuchen wollen |

## Wie es weitergeht

Vor der Abgabe: Widersprüche und Wissens-Diff in der App, Claude als Antwortmodell, öffentliche Demo, Schlussmessung.

Danach interessiert uns eine größere Frage: **Verringert gut strukturiertes Wissen den Abstand zwischen kleinen und großen Sprachmodellen?** Axiom eignet sich als Versuchsaufbau, weil sich Modell und Wissensaufbereitung getrennt austauschen lassen. Hypothese und Versuchsplan: [Forschungsfrage](docs/user/forschung.md).

---

*Der Projektordner heißt intern noch `everlast`, daher das Präfix `EVERLAST_` in den Einstellungen.*
