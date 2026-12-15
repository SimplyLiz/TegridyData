# 0001: Embeddings über OpenAI, lokal vorerst bge-m3

Stand: 2026-12-15 · Entschieden von Lisa, Modellgröße noch offen

**Entscheidung:** Auf dem Hetzner-Server kommen die Embeddings von OpenAI. Beim Entwickeln auf dem Mac läuft vorerst bge-m3 über Ollama, ohne Schlüssel und Kosten. Auf dem Server läuft kein Embedding-Modell.

**Folgen:**
- Vektoren verschiedener Modelle sind nicht vergleichbar. Modell und Dimension werden zu jedem Embedding gespeichert. Die Suche vergleicht nur Vektoren desselben Modells, ein Wechsel heißt neu einbetten.
- Mit bge-m3 gemessener Recall gilt nicht für den Server. Schwellen, Messung A/B/C und die zurückgehaltenen Fälle laufen mit dem OpenAI-Modell.
- Dokumenttexte und Suchfragen gehen an zwei Anbieter: Anthropic und OpenAI. README und Upload-Dialog nennen beide.
- Fällt OpenAI aus, bleibt die Stichwortsuche. Der Suchstatus ist dann `teilweise`.

**Offen, entscheidet Versuch 2:** `text-embedding-3-small` (1536 Dimensionen, etwa 0,02 $ je Million Tokens) oder `text-embedding-3-large` (3072, etwa 0,13 $). Preise abgeleitet aus den Seiten je Dollar in der OpenAI-Doku.
