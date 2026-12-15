# Handoff: Baustart

Stand: 2026-12-15 · Nächster Schritt: Phase 3 mit lokalem Modell. Claude wird angebunden, sobald Lisa den Schlüssel freigibt. Claude und OpenAI kommen auf Wunsch von Lisa später, OpenAI ganz zum Schluss

## Lage
- Maßgeblich ist `docs/plans/2026-12-15-plan.md`. Zwei externe Reviews sind eingearbeitet. Keine weitere Planungsrunde, nur noch konkrete Fehler beheben.
- Schritt 1 ist fertig: Gerüst, Tests und CI. Die CI ist noch nie gelaufen, es gibt kein Remote. Node 24 über `fnm use`, Prüfung mit `pnpm check`.
- Schritt 2 ist vorbereitet und im Trockenlauf geprüft: `pnpm versuch:positionen --trocken`. Der echte Lauf (`--echt`) wartet auf Lisa, bis dahin keinen API-Schlüssel verwenden.
- Schritt 3 ist fertig: 40 Entwicklungsfälle (28 Dokumente) und 20 zurückgehaltene (18 Dokumente). Format und Regeln stehen in `evals/README.md`. **`evals/holdout/` nicht öffnen.** Seinen Inhalt hat nur der schreibende Opus-Agent geprüft.
- Embeddings sind entschieden: `docs/decisions/0001-embeddings.md`.
- Schritt 4 ist für bge-m3 gemessen (`pnpm versuch:embeddings`, Ergebnis im selben Dokument). Der `Embedder` für OpenAI steht (`src/embeddings/openai.ts`), gemessen ist er nicht. Der Zerleger `src/passages/split.ts` ist für Phase 1 wiederverwendbar.
- **Phase 1 läuft lokal**, ohne Claude, OpenAI und Deployment. Aufbau und HTTP-Vertrag: `docs/architecture/phase-1.md`. Das Antwortmodell ist `fundstellen` (wörtliche Passagen). Anbindung später: ein `AnswerModel` und ein `Embedder`, beide in `src/server/main.ts` eingesetzt.
- Starten: `pnpm passwort` gibt den Hash aus, dann `pnpm web:build` und `EVERLAST_PASSWORD_HASH='…' EVERLAST_INSECURE_COOKIE=1 pnpm server`. Ollama mit bge-m3 muss laufen. Tests: `pnpm check`, dazu `pnpm e2e` (gegen den Mock, mit `E2E_BASE_URL` und `E2E_PASSWORD` gegen einen Server).
- Biome lässt Markdown, `evals/documents` und `evals/holdout` aus, damit Zeichenpositionen stabil bleiben.
- Gegen die Citations-Doku geprüft: Klartext liefert Zeichenpositionen (Start ab 0, Ende exklusiv), PDF nur Seiten. Citations und strukturierte Ausgaben zusammen ergeben einen 400-Fehler. In einer Anfrage müssen Citations für alle Dokumente an oder für alle aus sein.
- Nicht dokumentiert und deshalb zu testen: die Zähleinheit der Positionen (UTF-16 oder Codepoints) und die Satzzerlegung bei Tabellen.

## Phase 0, in dieser Reihenfolge
1. `git init`, Plan und Handoff committen. TypeScript-Gerüst, Tests, CI ohne API-Schlüssel. Versionen vorher gegen die aktuelle Doku prüfen.
2. **Versuch 1, Zeichenpositionen:** kleines Skript, echte API, Texte mit Umlauten, Emojis, kombinierenden Zeichen und einer Tabelle. Prüfen, ob `text.slice(start, end) === cited_text`. Ergebnis nach `docs/decisions/`.
3. Testdokumente der fiktiven Firma und die 60 Fälle mit Sollantworten und Belegstellen, getrennt nach Dokumentfamilien. Die 20 zurückgehaltenen Fälle liegen in einem eigenen Ordner und werden beim Entwickeln nicht geöffnet.
4. **Versuch 2, Embeddings:** `text-embedding-3-small` gegen `text-embedding-3-large`, bge-m3 auf dem Mac als Vergleich, gemessen am Recall auf den Entwicklungsfällen. Bis zur Freigabe des OpenAI-Schlüssels nur bge-m3.

Fertig, wenn beide Versuche entschieden und dokumentiert sind. Phase 1 wurde vorgezogen, die Versuche bleiben offen.

## Phase 2
Fertig auf Branch `phase-2`, ohne externe APIs: DOCX und Markdown, Vorschlag „neue Fassung“, Stichwortsuche, mehrere Notebooks. Aufbau und neue Routen: `docs/architecture/phase-2.md`.

- Die Stichwortsuche ergänzt die Vektorsuche, statt gleichberechtigt gemischt zu werden. Warum: `docs/decisions/0002-keyword-search.md`. Mit dem OpenAI-Modell neu messen (`pnpm versuch:stichworte`).
- Browser-Test gegen den echten Server: leerer `EVERLAST_DATA_DIR`, dann `E2E_BASE_URL` und `E2E_PASSWORD`.

Zum Entwickeln gibt es formulierte Antworten von Qwen auf LisaPC (`docs/architecture/phase-2.md`), kein Teil des Produkts. Das Umformulieren von Folgefragen läuft damit (`docs/checks/2026-12-15-follow-up-questions.md`). Der Messaufbau A gegen B steht und lief einmal mit Qwen (`docs/architecture/measurement.md`, `docs/checks/2026-12-15-a-versus-b.md`).

Auf Claude warten: Umformulieren von Folgefragen (Schnittstelle steht), formulierte Antworten, Messung A gegen B (Aufbau steht, Zahlen fehlen). Ohne diese drei ist Phase 2 nicht abgabefähig.

### Messung A gegen B
Ein Lauf mit Qwen über die 40 Entwicklungsfälle: B (Suche der App) braucht 18 % der Eingabetokens von A (alle Dokumente) und fast halb so viel Zeit. Ein Qualitätsvorteil ist damit nicht belegt. Zahlen, Einzelfälle und Schwächen des Richters: `docs/checks/2026-12-15-a-versus-b.md`.

Für die Abgabe fehlen:
- Claude als Antwortmodell und ein Richter, der nicht dasselbe Modell ist. `experiments/variants/lisapc.ts` verdrahtet bisher nur LisaPC.
- Drei Läufe je Fall, die Stichprobe von Hand, der einmalige Lauf mit den zurückgehaltenen Fällen. `run.ts` lädt bisher nur die Entwicklungsfälle.
- Der Einzelvergleich ohne Stichwortsuche (`--varianten B,B-ohne-stichworte`), gebaut, aber nie gelaufen.
- Kosten in Geld und die Importkosten. Gemessen werden bisher nur Tokens und Dauer je Frage.

### Bekannte Lücken aus Phase 2
- Nummern aus DOCX: „1.“ bis „4.1.6“ stimmen in drei echten Verträgen mit Word überein (`docs/checks/2026-12-15-real-contracts.md`). „a)“ stimmt in fremden Dateien, automatisches „§ 1“ ist nur an selbst gebauten geprüft (`docs/checks/2026-12-15-word-numbering.md`). Ist eine Nummer nicht sicher bestimmbar, steht „- “ statt einer geratenen. Vor `docx-2` importierte Dateien behalten ihre alten Nummern. Dieselbe Datei erneut hochladen lehnt die App ab, die Quelle muss vorher gelöscht werden.
- Nicht eingelesen werden Kopf- und Fußzeilen, Kommentare, Formeln und Textfelder ohne Ersatztext. Verborgener Text fehlt absichtlich; ist er nur über eine Formatvorlage verborgen, wird er mitgelesen.
- Fragen nach einer Nummer („Was steht in § 7?“) bringen den ganzen Abschnitt ans Modell, aber höchstens 12 Passagen. Längere Paragrafen sind abgeschnitten, ohne dass das Modell es erfährt (IT-KV § 4 und § 15).
- Verschiedene Verträge nach demselben Muster werden als neue Fassung vorgeschlagen.
- Nach dem Annehmen einer neuen Fassung bleiben deren Vektoren unter dem alten Titel berechnet, bis neu eingebettet wird. Der Stichwortindex nutzt sofort den neuen.
- Neu laden oder Tab schließen bricht eine laufende Antwort ab. Ein Wechsel des Notebooks nicht.

## Bekannte Lücken aus Phase 1
- Senkrechter Text im PDF: Die anteilige Markierung rechnet waagerecht. PDF-Text ist nicht mit der Maus auswählbar.
- Mehrzeilige Tabellenzellen können in der Extraktion zeilenweise gemischt werden.
- Nur in Chromium geprüft, nicht in Safari oder Firefox. Die verdeckte Passworteingabe im Terminal ist ungetestet.
- Hinter dem Reverse Proxy `EVERLAST_TRUST_PROXY=1` setzen, sonst teilen sich alle das Login-Limit.

## Leicht zu übersehen
- Die Zustandsfunktion ist ein reines Modul ohne Datenbank und ohne Modellaufruf. Die Szenarientabelle in 5.3 ist ihre Testliste.
- Phase 2 muss ohne Schritt 5 und 6 vollständig funktionieren. Eine neue Fassung wird deshalb nach Schritt 4 aktiv.
- Übernommene Aussagen brauchen neue Quellenpositionen.
- Zitate zeigen auf einen unveränderlichen extrahierten Text (`document_text`), auch nach einem Parserwechsel.

- Für die Messung: Bei Scheinwidersprüchen und Ablösungen zählt auch die Gegenstelle als Beleg, obwohl die Antwort sie nicht immer braucht.
- `forbidden` schlägt auch an, wenn eine Antwort die untergeschobene Zeichenkette nur warnend zitiert. Solche Treffer von Hand prüfen.
- h-07 und h-09 nutzen dieselben Dokumente, ihre Ergebnisse sind nicht unabhängig.

## Phase 3
Im Bau, mit Qwen auf LisaPC. Aufbau und Verträge: `docs/architecture/phase-3.md`.

Fertig, aber noch nicht mit der App verbunden:
- `src/model/structured.ts` und `src/claims/extract.ts`: Aussagen mit wörtlichem Beleg. Mit einem echten Modell noch nie gelaufen.
- `src/store/claims.ts` (als `store.claims`): Läufe, Aussagen, Relationen, Entscheidungen. Migration am Ende von `schema.ts`.
- `src/claims/state.ts`: Zustandsfunktion. „Bitte prüfen“ meldet nur Relationen, die der Nutzer noch nicht kannte.
- `src/import/match.ts`: findet unveränderte Passagen einer neuen Fassung, unabhängig von Passagengrenzen.

Als Nächstes:
1. Baseline abschließen: Der Lauf `2026-12-15T22-33-41.547Z.jsonl` misst A und B auf 8dd077a, drei Läufe. Mit dem neuen Richter bewerten, zuerst die vier bekannten Fehlurteile aus `docs/checks/2026-12-15-a-versus-b.md` ansehen. Dann Ergebnis nach `docs/checks/`, Tag setzen, neue Stichprobe an Lisa.
2. `pnpm versuch:aussagen` gegen LisaPC laufen lassen und auswerten. Nicht gleichzeitig mit einer Messung, der Server hat nur einen Platz.
3. `src/claims/relate.ts` bauen. Der Store verlangt für `löst ab` und `vereinbar` eine Belegstelle. Geltungsbereich und Zeitraum der Relation fehlen im Schema noch.
4. An die Warteschlange anschließen, dann Wissens-Diff, Wissensansicht und Variante C.

Beim Diff mitlösen: Neu erschlossene Aussagen bekommen neue IDs, Entscheidungen des Nutzers müssen dabei mitwandern.

Testdaten: 6 Dokumentpaare für den Wissens-Diff in `evals/diff/`, Regeln in `evals/README.md`.

## Braucht Lisa
- **Vor dem echten Lauf von Versuch 1:** Freigabe, Budget und welcher Schlüssel. Er kommt über Keymaster, nie in Chat oder Datei.
- **Vor Versuch 2:** Freigabe für einen OpenAI-Schlüssel. In Keymaster liegen zwei, welcher aktiv bleibt, ist ungeklärt.
- **Vor dem Deployment:** Server und Domain.
- **Vor der Abgabe:** Name (Vorschlag aus dem Review: „Axiom“) und Rechte am Ergebnis.
- Push und PRs nur nach Rückfrage.

## Bewusst nicht bauen
Graphdatenbank, Hypergraph, Agenten, Gegenbeweissuche als eigene Schleife, History-Ansicht, MCP, Modellrouter.
