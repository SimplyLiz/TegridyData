# Zitate mit dem Entwicklungsmodell

Stand: 2026-12-15 · Qwen4-35B-A3B (Q4) auf LisaPC · 40 Entwicklungsfälle, 10 Passagen aus der Vektorsuche, Temperatur 0, ein Lauf

**Ergebnis:** Qwen zitiert wörtlich genug, um Antworten, Streaming und Belege ohne API-Kosten zu entwickeln. Inhaltlich macht es Fehler. Die Zahlen gelten nicht für Claude.

| Messwert | Ergebnis |
|---|---|
| Gültige Zitate | 139 von 139, davon 1 mit falscher Passagennummer |
| Erwartete Faktengruppen im Antworttext | 54 von 56 |
| Erwartete Belegstellen zitiert | 72 von 76 (75 waren unter den Passagen) |
| Erstes Zeichen, Median | 2,7 s |

Rohdaten: `experiments/quotes/results/`. Wiederholen mit `pnpm versuch:zitate`.

## Was dafür nötig war
- **Erster Lauf:** 4 von 169 Zitaten ungültig. Alle vier standen wörtlich in einer anderen Passage als genannt. Der Code sucht deshalb auch dort und nimmt das Zitat nur, wenn genau eine andere Passage passt.
- **Zweiter Lauf:** Qwen schloss in zwei Antworten mit `</zitat nr="1">`, der Parser verschluckte den Rest. Er nimmt jetzt beide Formen.
- **Prompt:** Sätze endeten mit „sagt Nein:“ und überließen den Inhalt dem Zitat. Regel und Beispiel dagegen helfen meist, nicht immer.

Parser und Prompt sind an denselben Fällen verbessert, an denen gemessen wurde. Die 139 von 139 sind deshalb kein unabhängiger Beleg.

## Beobachtete Fehler von Qwen
- `preise-standardpreis-offen`: nennt 62 € als gültig, obwohl kein Beschluss den anderen ersetzt, und spricht zugleich von einem Widerspruch.
- `produkt-umgebungstemperatur`: entscheidet sich trotz Widerspruch für „Nein“.
- `urlaub-teilurlaub`: kommt nicht auf 10 Tage.
- Einzelne unvollständige Sätze und englische Wörter.

Die Faktenprüfung sucht nur Zeichenketten. Die ersten beiden Fehler zählt sie als richtig.
