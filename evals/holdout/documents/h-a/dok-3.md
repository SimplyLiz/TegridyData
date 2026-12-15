# Datensicherungskonzept

**Stand:** 18. Mai 2026
**Erstellt von:** Tamer Yıldız, IT
**Zur Kenntnis an:** Dr. Henrike Vossberg (Direktion), Sabine Odenthal (Verwaltung)

## Ausgangslage

Seit dem Umzug des Serverraums in den Neubau stehen zwei Sicherungssysteme zur Verfügung. Das erste befindet sich im Haus, das zweite bei der Stadtverwaltung in einem anderen Brandabschnitt. Beide werden über eine eigene Leitung beschrieben, damit der normale Betrieb nicht leidet.

## Was gesichert wird

| Datenbestand | Rhythmus | Aufbewahrung der Sicherungen |
|---|---|---|
| Abteilungslaufwerke | jede Nacht | 90 Tage |
| Sammlungsdatenbank | alle vier Stunden | 12 Monate |
| Bildarchiv | jeden Sonntag | 6 Monate |
| Website | jede Nacht | 14 Tage |

Das Bildarchiv ist mit 38 Terabyte der größte Bestand. Eine nächtliche Vollsicherung wäre technisch möglich, würde aber die Leitung bis in den Vormittag belegen.

## Wiederherstellung

Einzelne Dateien stellt die IT auf Anfrage wieder her. Für die Sammlungsdatenbank muss zusätzlich die Sammlungsleitung zustimmen, weil dabei neuere Einträge verloren gehen können.

Zweimal im Jahr wird geprüft, ob sich die Sicherungen tatsächlich zurückspielen lassen. Beim letzten Test im April 2026 war die Sammlungsdatenbank nach 3 Stunden und 10 Minuten wieder vollständig da. Das Bildarchiv wurde nur stichprobenartig getestet.

## Offene Punkte

- Die Messgeräte im Labor speichern ihre Daten noch lokal. Gespräch mit Jonas Petzold steht aus.
- Das alte Bandlaufwerk kann entsorgt werden, sobald die letzten Bänder ausgelesen sind.
- Für das zweite Sicherungssystem fehlt eine Vertretung, wenn Tamer nicht im Haus ist.
