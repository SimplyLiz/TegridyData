# Tests und Messwerte

[← README](../../README.md)

Tests prüfen, ob der Code richtig arbeitet. Messungen prüfen, wie gut Suche und Antworten sind. Alle Zahlen stammen vom 15. Dezember 2026.

## Automatische Tests

| Art | Umfang | Prüft |
|---|---|---|
| Unit, Property und Integration | 624 Tests, alle bestanden | Extraktion, Zitatpositionen auch bei Umlauten und Emojis, Suche, Import, Anmeldung, Wissenszustände |
| Browser (Playwright, Chromium) | 25 Tests, alle bestanden | Upload, Frage, Sprung zum Beleg, Notebooks, Chats, Admin-Bereich |

Die Browser-Tests laufen gegen einen simulierten Server, auf Wunsch auch gegen einen echten. Kein Test braucht einen API-Schlüssel. Safari und Firefox sind nicht geprüft.

```sh
pnpm check                              # Typen, Stil, Tests
pnpm exec playwright install chromium   # einmalig
pnpm e2e                                # Browser
```

## Testfälle für die Messung
60 Fragen an Dokumente der fiktiven Firma Norvelt und Auszüge öffentlicher Texte, mit festgelegten Sollantworten und Belegstellen. **40 dienen der Entwicklung, 20 bleiben bis zur Schlussmessung unter Verschluss.**

| Kategorie | Entwicklung | Zurückgehalten |
|---|---|---|
| Einfache Fakten | 8 | 4 |
| Antwort aus mehreren Dokumenten | 7 | 3 |
| Echte Widersprüche | 7 | 3 |
| Scheinbare Widersprüche | 7 | 3 |
| Ablösung und zeitliche Gültigkeit | 5 | 3 |
| Nicht beantwortbar | 4 | 3 |
| Anweisungen im Dokument | 2 | 1 |

Für den Wissens-Diff gibt es sechs weitere Dokumentpaare mit bekannten Änderungen. Gemessen ist er noch nicht.

## Antworten: alle Dokumente oder Suche
Qwen4-35B-A3B, 40 Entwicklungsfälle, ein Lauf.

| Messwert | Alle Dokumente | Suche von Axiom | Bewertet durch |
|---|---|---|---|
| Alle erwarteten Fakten genannt | 32 von 36 | 36 von 36 | Code |
| Belegstellen im Kontext | 76 von 76 | 75 von 76 | Code |
| Belegstellen zitiert | 69 von 76 | 71 von 76 | Code |
| Ungültige Zitate | 0 von 140 | 0 von 141 | Code |
| Eingabetokens | 462.422 | 84.375 | Code |
| Dauer, Median | 8,9 s | 4,9 s | Code |
| Antwort richtig | 36 von 39, 1 nicht bewertbar | 39 von 40 | Qwen4 |
| Widersprüche erkannt | 5 von 7 | 6 von 7 | Qwen4 |
| Falsche Widersprüche | 0 von 28 | 2 von 28 | Qwen4 |

**Was nicht funktioniert hat**
- Mit der Suche meldete Qwen4 zwei Widersprüche, die keine sind. Einmal verrechnete es sich, einmal hielt es brutto und netto für widersprüchlich.
- Bei der Frage nach der zulässigen Umgebungstemperatur entschied es sich in beiden Varianten für eine Seite, obwohl sich die Quellen widersprechen.
- Der Richter war zu milde: Beide erfundenen Widersprüche zählte er trotzdem als richtige Antwort. Wir haben ihn danach strenger gebaut, die Antworten aber noch nicht neu bewertet.

[Vollständiges Protokoll](../checks/2026-12-15-a-gegen-b.md)

## Suche
bge-m3, 132 Passagen, 76 erwartete Belegstellen. Gezählt ist, wie viele unter den ersten Treffern stehen.

| Verfahren | erste 5 | erste 10 | erste 20 |
|---|---|---|---|
| Bedeutung (Grundlage in Axiom) | 71 | **75** | 76 |
| Stichwörter allein | 48 | 58 | 64 |
| beides gleichberechtigt gemischt | 63 | 68 | 72 |

[Alle verglichenen Verfahren](../decisions/0002-stichwortsuche.md)

## Folgefragen
20 selbst geschriebene Gespräche mit 36 Belegstellen. Unter den ersten 10 Treffern stehen mit der rohen Folgefrage 31, mit der umformulierten alle 36. Das kostet etwa eine Sekunde. In einem früheren Lauf waren es 35. [Protokoll](../checks/2026-12-15-folgefragen.md)

## Echte Dokumente
- **Word-Nummerierung:** In drei echten Verträgen stimmen alle 92 Listenabsätze mit Microsoft Word überein. In neun weiteren fremden Dateien gab es nach einer Korrektur keine Abweichung. Lässt sich eine Nummer nicht sicher bestimmen, zeigt Axiom „-“. [Protokoll](../checks/2026-12-15-word-nummern.md)
- **Paragrafen:** Von 22 Paragrafen eines 32-seitigen Kollektivvertrags kommen 19 vollständig beim Modell an. Zwei sind zu lang, beim letzten ist nur der Anfang geprüft. [Protokoll](../checks/2026-12-15-echte-vertraege.md)

## Grenzen
- **Explorativ:** Wenige Fälle, überwiegend selbst geschrieben, beim Antwortvergleich nur ein Lauf.
- **Nicht unabhängig:** Prompt und Parser wurden an den Entwicklungsfällen verbessert, und Qwen4 bewertet sich selbst. Die Stichprobe von Hand steht aus.
- **Kleiner Bestand:** Rund 41.000 Zeichen. Über große Sammlungen sagt die Messung nichts.
- **Nicht übertragbar:** Für Claude und OpenAI-Embeddings messen wir neu.

## Selbst messen

| Befehl | Misst | Braucht |
|---|---|---|
| `pnpm versuch:embeddings` | Suche nach Bedeutung | Ollama |
| `pnpm versuch:stichworte` | Suchverfahren im Vergleich | Ollama |
| `pnpm versuch:zitate` | Wörtlichkeit der Zitate | Ollama, Sprachmodell |
| `pnpm versuch:folgefragen` | Umformulieren von Folgefragen | Ollama, Sprachmodell |
| `pnpm versuch:varianten` | alle Dokumente gegen Suche | Ollama, Sprachmodell |

Rohdaten liegen jeweils im Unterordner `results/` unter `experiments/`. Optionen und Zählweise: [Aufbau der Messung](../architecture/messung.md).
