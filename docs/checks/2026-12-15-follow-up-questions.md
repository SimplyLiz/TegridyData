# Folgefragen umformulieren

Stand: 2026-12-15 · Qwen4-35B-A3B auf LisaPC · 20 selbst geschriebene Gespräche zu Entwicklungsfällen, 36 Belegstellen, 132 Passagen, nur Vektorsuche

**Ergebnis:** Umformuliert finden sich alle Belege unter den ersten 10, mit der rohen Folgefrage fehlen 5. Die Zahlen gelten nicht für Claude.

| Gesucht mit | k=1 | k=3 | k=5 | k=10 | MRR |
|---|---|---|---|---|---|
| Folgefrage roh | 16 | 27 | 30 | 31 | 0,790 |
| umformuliert | 19 | 30 | 33 | 36 | 0,877 |
| ausformulierte Frage des Falls | 19 | 34 | 36 | 36 | 0,917 |

- Am meisten hilft es bei knappen Fragen. Schlechtester Rang der Belege: „Und in Linz?“ 41 → 3, „Und für Neukunden?“ 31 → 2, „Und die an der Decke?“ 20 → 2.
- Die fünf Fragen, die schon allein verständlich waren, blieben im ersten Lauf wörtlich gleich.
- Es kostet etwa eine Sekunde vor der Suche, nur bei Folgefragen.

Rohdaten: `experiments/followups/results/`. Wiederholen mit `pnpm versuch:folgefragen`.

## Grenzen
- Die Gespräche und der Prompt stammen vom selben Autor. Der Prompt wurde nach der Messung nicht geändert.
- Einzelne Belege rutschen ab, etwa bei „Wird es billiger, wenn er 25 davon hat?“ im ersten Lauf von Rang 2 auf 5.
- Qwen ließ bei „Wo ruft der am Sonntag an?“ das Wort „Premium“ weg.
- Drei Läufe ergaben trotz Temperatur 0 nicht dieselben Zahlen. Die Tabelle zeigt den letzten. Im ersten scheiterte eine Anfrage mit `fetch failed`, Ursache unbekannt, danach nicht mehr aufgetreten. Dort lag der Wert für k=10 bei 35.
