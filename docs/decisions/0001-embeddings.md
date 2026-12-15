# 0001: Embeddings über OpenAI, lokal vorerst bge-m3

Stand: 2026-12-15 · Entschieden von Lisa, Modellgröße noch offen

**Entscheidung:** Auf dem Hetzner-Server kommen die Embeddings von OpenAI. Beim Entwickeln auf dem Mac läuft vorerst bge-m3 über Ollama, ohne Schlüssel und Kosten. Auf dem Server läuft kein Embedding-Modell.

**Folgen:**
- Vektoren verschiedener Modelle sind nicht vergleichbar. Modell und Dimension werden zu jedem Embedding gespeichert. Die Suche vergleicht nur Vektoren desselben Modells, ein Wechsel heißt neu einbetten.
- Mit bge-m3 gemessener Recall gilt nicht für den Server. Schwellen, Messung A/B/C und die zurückgehaltenen Fälle laufen mit dem OpenAI-Modell.
- Dokumenttexte und Suchfragen gehen an zwei Anbieter: Anthropic und OpenAI. README und Upload-Dialog nennen beide.
- Fällt OpenAI aus, bleibt die Stichwortsuche. Der Suchstatus ist dann `teilweise`.

**Offen, entscheidet Versuch 2:** `text-embedding-3-small` (1536 Dimensionen, etwa 0,02 $ je Million Tokens) oder `text-embedding-3-large` (3072, etwa 0,13 $). Preise abgeleitet aus den Seiten je Dollar in der OpenAI-Doku.

## Versuch 2, Teil bge-m3

Gemessen am 2026-12-15 auf den Entwicklungsfällen: 132 Passagen, 76 Belegstellen in 36 Fällen, 4 Fälle ohne Belege. Reine Vektorsuche. Wiederholbar mit `pnpm versuch:embeddings`, Rohdaten in `experiments/embeddings/results/`.

| k | höchstens möglich | nur Text | mit Titel und Überschriften | Zufall |
|---|---|---|---|---|
| 1 | 36 | 34 | 35 | 0,8 % |
| 3 | 72 | 63 | 66 | 2,3 % |
| 5 | 76 | 69 (90,8 %) | 71 (93,4 %) | 3,8 % |
| 10 | 76 | 75 (98,7 %) | 75 (98,7 %) | 7,6 % |
| 20 | 76 | 76 | 76 | 15,2 % |

- „Höchstens möglich“: Viele Fälle haben mehrere Belegstellen, auf Platz 1 passt nur eine. Die Werte bei k = 1 und 3 sind deshalb nicht als Prozent von 76 zu lesen.
- Titel und Überschriftenpfad gehen vorerst mit in die Eingabe. Der Vorsprung von zwei Belegstellen bei k = 5 ist zu klein für einen Nachweis, mit OpenAI werden wieder beide Varianten gemessen.
- Einziger Beleg jenseits von Rang 10: `urlaub-teilurlaub/anwendung` (Rang 13 und 19). Die Frage nennt nur Daten, der Beleg verweist auf einen Paragrafen.
- Bei k ab 10 ist kaum noch Platz für Unterschiede. Der OpenAI-Vergleich muss sich auf k = 3 und 5 sowie auf die einzelnen Ränge stützen. Liegen small und large dort gleichauf, spricht der Preis für small.
- Der Bestand ist klein. Für größere Notebooks sagt die Messung nichts aus.
