# Testfälle

60 Fälle nach Abschnitt 8 des Plans: 40 zum Entwickeln, 20 zurückgehalten.

| Pfad | Inhalt |
|---|---|
| `documents/<familie>/` | Dokumente der Entwicklungsfälle |
| `cases/<familie>.json` | Dokumentliste und Fälle einer Familie, Format in `schema.ts` |
| `holdout/` | Dasselbe für die 20 zurückgehaltenen Fälle |

`node evals/check.ts dev` oder `holdout` prüft einen Teil. `pnpm test` prüft beide und dass sie nichts gemeinsam haben.

## Holdout nicht öffnen
`holdout/` wird beim Entwickeln weder gelesen noch durchsucht und nur einmal am Ende ausgewertet. Die Prüfung nennt deshalb nur IDs und Pfade, nie Inhalte. `.ignore` nimmt den Ordner aus der Suche mit `rg`.

## Regeln
- Ein Fall läuft gegen **alle** Dokumente seines Teils, außer den unter `deselected` genannten. Dokumente verschiedener Familien dürfen sich deshalb nicht ungewollt widersprechen.
- Zitate sind wörtlich und im Dokument eindeutig. Zeichenpositionen berechnet der Code daraus. Dokumente nach dem Anlegen nicht umformatieren.
- `facts` sind die Teile der Antwort, die Code prüft: Jede Gruppe muss vorkommen, je Gruppe genügt eine Schreibweise.
- Neuer heißt nicht gültig: `löst-ab` braucht eine wörtliche Belegstelle (`proof`), sonst ist es `widerspricht`.
- `unklar` steht nur dort, wo der Text selbst einen Hinweis auf verschiedene Geltungsbereiche gibt. Eine reine Vermutung bleibt `widerspricht`.
