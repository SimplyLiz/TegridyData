# Messung der Varianten

Stand: 2026-12-15. Setzt Abschnitt 8 des Plans um, bisher für A und B. Code: `experiments/variants/`.

## Aufbau
Modell, Prompt und Zitatprüfung sind gleich, nur die Passagen unterscheiden sich (`variants.ts`):
- **A**: alle aktiven Dokumente vollständig, je Dokument eine Passage.
- **B**: die Suche der App mit `TOP_K` aus `answers.ts`.
- **B-ohne-stichworte**: wie B, nur Vektorsuche. Läuft nur auf Wunsch.

Eine weitere Variante ist eine Funktion „Fall → Passagen“ in `VARIANTS`. Die Dokumente laufen durch den echten Import in einen temporären Ordner. Weicht der extrahierte Text vom Original ab, bricht der Lauf ab, weil sonst die Belegstellen verrutschen.

## Befehle
Vor 1 und 2 steht `NODE_EXTRA_CA_CERTS=~/.config/madison-ca.pem keymaster exec LISAPC_API_KEY --reason "…" --`. Schritt 1 braucht dazu Ollama mit `bge-m3`.

1. `pnpm versuch:varianten [--varianten A,B] [--laeufe 3] [--faelle N] [--weiter <datei>]`: schreibt jede Antwort sofort nach `results/`. `--weiter` wiederholt Gescheitertes und holt Fehlendes nach. Nicht neu genannte Optionen bleiben.
2. `pnpm versuch:varianten:bewerten <datei>`: Urteile daneben, je Richter und Prompt eine Datei. Nochmals aufrufen setzt fort. Am Ende entstehen `….stichprobe.md` für die Prüfung von Hand und `….schluessel.json` mit den Varianten dazu.
3. `pnpm versuch:varianten:auswerten <datei> [--urteile <datei>]`: Tabellen auf der Konsole, auch ohne Urteile.

## Zählweise
- Gescheiterte Antworten bleiben im Nenner. Nicht Bewertbares zählt weder als richtig noch als falsch und steht daneben.
- Fällt in B ein Suchweg aus, ist die Antwort gescheitert. Die App würde mit dem anderen Weg antworten, hier würde das den Ausfall messen.
- Eine Belegstelle gilt als gefunden oder zitiert, wenn Passage oder Zitat sie berührt.
- Erstes Zeichen und Dauer zählen ab der Frage, also mit Suche.
- Der Richter sieht Frage, Antwort, Zitate und Dokumenttitel, nie Variante oder Lauf. Die Sollantwort sieht er nur beim Urteil „richtig“.

## Grenzen
- Die Zahlen von Qwen gelten nicht für Claude.
- Bewertet Qwen seine eigenen Antworten, ist das kein unabhängiges Urteil. Deshalb die Stichprobe von Hand.
- Das Korpus hat rund 41 000 Zeichen und passt ganz in den Kontext. Wie A bei großen Beständen abschneidet, zeigt die Messung nicht.
- A schickt fast immer denselben Textanfang. Der Prompt-Cache des Servers begünstigt A deshalb bei der Dauer.
- Das Modell läuft mit Temperatur 0. Drei Läufe zeigen also nur, wie stark der Server schwankt, nicht die Streuung bei freierer Auswahl.
- Gemessen wird nur an den Entwicklungsfällen.
