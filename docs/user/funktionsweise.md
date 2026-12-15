# Funktionsweise

[← README](../../README.md)

## Vom Dokument zum Index
1. **Speichern.** Das Original bleibt unverändert. Eine neue Fassung ersetzt es nicht, sie kommt dazu.
2. **Lesen.** Axiom zieht den Text heraus und merkt sich, wo er steht, bei PDFs mit Seite und Koordinaten. PDF und DOCX werden in einem eigenen Thread gelesen, damit eine problematische Datei den Server nicht blockiert.
3. **Zerlegen.** Der Text wird an Absätzen in Passagen geteilt, in der Regel bis 800 Zeichen. Jede kennt ihren Überschriftenpfad.
4. **Indexieren.** Jede Passage bekommt einen Vektor für die Bedeutung und einen Eintrag im Stichwortindex.

## Von der Frage zur Antwort
1. **Frage verstehen.** Aus „Und in Linz?“ wird mit dem Verlauf eine eigenständige Suchfrage. Scheitert das, sucht Axiom mit der Originalfrage.
2. **Suchen.** Die 10 besten Treffer nach Bedeutung bleiben immer dabei. Bis zu 3 Stichworttreffer kommen hinzu, bei Fragen nach einer Nummer auch der genannte Abschnitt.
3. **Formulieren.** Das Modell bekommt nur diese Passagen und die Anweisung, jede Aussage zu belegen, Widersprüche zu nennen und bei fehlenden Angaben nicht zu raten.
4. **Prüfen.** Der Code sucht jedes Zitat im Original. Was nicht passt, wird nicht als Beleg angezeigt.

### Warum die Stichwortsuche nur ergänzt
Üblich ist, beide Trefferlisten gleichberechtigt zu mischen. Auf unseren Fällen hat das geschadet: Unter den ersten 10 Passagen standen 68 statt 75 von 76 Belegstellen. Deshalb ergänzen Stichwörter nur, was die Vektorsuche übersieht, etwa „Nummer 4.1.3“. [Zur Entscheidung](../decisions/0002-stichwortsuche.md)

### Wenn etwas ausfällt

| Ausfall | Verhalten |
|---|---|
| ein Suchweg | Antwort mit Hinweis, dass die Suche unvollständig war |
| beide Suchwege | Fehlermeldung, kein „nichts gefunden“ |
| Server während eines Imports | Import läuft nach dem Neustart weiter |
| Server während einer Antwort | Antwort wird als abgebrochen gespeichert |

## Widersprüche (im Bau)
Fertig sind bisher einzelne Bausteine mit Tests: das Herauslesen von Aussagen, ihre Speicherung, der Abgleich zweier Fassungen und die Zustandsberechnung. Sie sind noch nicht an Import und Oberfläche angeschlossen. Geplant ist dieser Ablauf:

1. **Aussagen herauslesen.** Gegenstand, Merkmal, Wert, Geltungsbereich und Zeitraum, jeweils mit wörtlichem Beleg.
2. **Vergleichen.** Das Modell ordnet Paare ein: gleich, vereinbar, widerspricht, löst ab oder unklar. Ein zweiter Durchgang prüft Widersprüche und Ablösungen nach.
3. **Zustand berechnen.** Eine reine Funktion leitet daraus ab, ob eine Aussage umstritten, zu klären oder überholt ist.

| Situation | Ergebnis |
|---|---|
| Zwei Beschlüsse nennen verschiedene Preise, keiner verweist auf den anderen | umstritten |
| 49 € für Neukunden, 62 € Standardpreis | kein Widerspruch, anderer Geltungsbereich |
| Eine Klarstellung hebt den alten Beschluss ausdrücklich auf | alter Beschluss überholt |
| Die Klarstellung wird abgewählt | Widerspruch wieder offen |

Der **Wissens-Diff** soll nach jedem Import zeigen, was neu, geändert, bestätigt, entfallen oder strittig ist. Ändert sich nur das Layout, muss er leer bleiben.
