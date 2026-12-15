# Testfälle

60 Fälle nach Abschnitt 8 des Plans: 40 zum Entwickeln, 20 zurückgehalten.

| Pfad | Inhalt |
|---|---|
| `documents/<familie>/` | Dokumente der Entwicklungsfälle |
| `cases/<familie>.json` | Dokumentliste und Fälle einer Familie, Format in `schema.ts` |
| `holdout/` | Dasselbe für die 20 zurückgehaltenen Fälle |
| `diff/` | 6 Dokumentpaare für den Wissens-Diff, siehe unten |

`node evals/check.ts dev` oder `holdout` prüft einen Teil. `pnpm test` prüft beide und dass sie nichts gemeinsam haben.

## Holdout nicht öffnen
`holdout/` wird beim Entwickeln weder gelesen noch durchsucht und nur einmal am Ende ausgewertet. Die Prüfung nennt deshalb nur IDs und Pfade, nie Inhalte. `.ignore` nimmt den Ordner aus der Suche mit `rg`.

## Regeln
- Ein Fall läuft gegen **alle** Dokumente seines Teils, außer den unter `deselected` genannten. Dokumente verschiedener Familien dürfen sich deshalb nicht ungewollt widersprechen.
- Zitate sind wörtlich und im Dokument eindeutig. Zeichenpositionen berechnet der Code daraus. Dokumente nach dem Anlegen nicht umformatieren.
- `facts` sind die Teile der Antwort, die Code prüft: Jede Gruppe muss vorkommen, je Gruppe genügt eine Schreibweise.
- Neuer heißt nicht gültig: `löst-ab` braucht eine wörtliche Belegstelle (`proof`), sonst ist es `widerspricht`.
- `unklar` steht nur dort, wo der Text selbst einen Hinweis auf verschiedene Geltungsbereiche gibt. Eine reine Vermutung bleibt `widerspricht`.

## Dokumentpaare für den Wissens-Diff
Getrennt von den 60 Fällen: Die Paare liegen nicht in `documents/`, kein Fall läuft gegen sie. `diff/documents/<paar>/` enthält `alt` und `neu`, `diff/pairs/<paar>.json` die Solländerungen (Format in `diff/schema.ts`). Prüfen mit `node evals/check.ts diff` oder `pnpm test`.

- `changes` ist vollständig: Jeder weitere Eintrag im Diff ist falsch. Bei `layout` und `tippfehler` ist die Liste leer.
- `unchanged` nennt Scheinänderungen, die nahe liegen und nicht gemeldet werden dürfen, mit Grund. Auch das Datum der Fassung (`dokumentstand`) ist keine Änderung des Wissens.
- `scope` steht bei Änderungen, deren Wortlaut gleich bleibt und deren Überschrift den Geltungsbereich ändert.
- Die Prüfung meldet bei `inhalt` jeden abweichenden oder in einen anderen Abschnitt verschobenen Satz ohne Eintrag, nur mit seiner Nummer.

## Demo-Suite Novara
Der zusammenhängende Ablauf über elf Dokumente liegt in `demo/novara`, Vorgehen und Stand in `docs/user/novara.md`. Er zählt nicht zu den 60 Fällen: Er ist beim Entwickeln bekannt und zeigt, ob der Ablauf funktioniert, nicht wie gut die App auf unbekannten Dokumenten ist. Auch aus ihm kommt nichts in Prompts.
