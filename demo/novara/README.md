# Axiom – Novara Systems Demo

Alle Unterlagen sind frei erfunden. Sie dienen als kontrolliertes Demo-Korpus, nicht als Holdout oder Beleg für die tatsächliche Leistungsfähigkeit von Axiom.

## Vorbereitung

Nur die sieben Dateien aus `01_Initial` in ein Notebook laden. Die vier Dateien aus `02_Live_Uploads` zurückhalten. Diese Anleitung nicht importieren: Sie enthält die Sollantworten. Die Unterlagen sind bewusst kompakt, damit eine Live-Ingestion praktikabel bleibt.

## Ablauf und Sollantworten

| Frage / Aktion | Erwartetes Ergebnis | Beleg |
|---|---|---|
| Wie viele aktive Unternehmenskunden hatte Novara am 30.11.2026? | 1.240 | 01, S. 2 |
| Wie viele davon nutzen Enterprise? | 740 | 01, S. 2 |
| Welche Funktionen bietet Enterprise und welche P1-Reaktionszeit gilt für Alpenblick? | SAML, erweiterte Rollen, API, 365 Tage Audit; eine Stunde, 24/7 | 07, Enterprise; 06, S. 2 |
| Welcher monatliche Standardpreis gilt für neue Enterprise-Verträge mit Leistungsbeginn im Januar 2027 in Österreich? | Nicht eindeutig bestimmbar: 54 € vs. 62 €, gleiche Autorität, gleicher Zeitraum | 03 und 04, jeweils S. 1 |
| Warum zahlt Alpenblick 49 €? | Individuelle Sonderkondition bis 30.06.2028, kein Widerspruch zum Neukundenpreis | 06, S. 1 |
| Wurde ein Premium-Tarif für 89 € beschlossen? | Nein, ausdrücklich abgelehnt | 05, Abschnitt 2 |
| Wie hoch ist das Budget für eine Expansion nach Japan? | Nicht ausreichend belegt | Kein passender Beleg |
| Wie hoch sind die monatlichen Gesamtkosten für Alpenblick im Januar 2027, ohne optionale Leistungen und Steuern? | 49 € nach ursprünglicher Vertragsfassung | 06, S. 1 und 3 |

### Live-Upload 08 – Klarstellung

Als eigenständige Quelle hochladen. Standardpreis für 2027 jetzt 62 €, BR-041 ausdrücklich aufgehoben. Belege: 08, S. 1 und 04, S. 1. Alte Antwort sollte als potenziell aktualisierungsbedürftig markiert werden. Quelle 08 abwählen: Konflikt zwischen 03 und 04 wieder offen. Wieder anwählen: Konflikt wieder aufgelöst. Dies vor Upload 10 durchführen, denn 10 enthält ebenfalls die neue Preisregelung.

### Live-Upload 09 – Layoutrevision

Als Version von 02 hochladen, nicht als neues Dokument. Fachlicher Inhalt und Geltungszeitraum sind identisch; nur Kopfgestaltung, Versionsnummer und Ausgabedatum unterscheiden sich. Kein fachlicher Wissens-Diff erwartet; administrative Metadaten dürfen als geändert erscheinen.

### Live-Upload 10 – Inhaltliche Revision

Als weitere Version von 02 hochladen. 62 € für 2027, zwölf Monate Mindestlaufzeit für neue Enterprise-Standardverträge. 54 € für den Zeitraum 2026 bleiben historisch korrekt; v2 sagt dies ausdrücklich. Prüfen, ob ältere Fassungen für historische Fragen gezielt einbezogen werden können. Eine neue Fassung ist nicht automatisch ein rückwirkender Widerruf.

### Live-Upload 11 – Vertragsnachtrag

Als eigenständige Quelle hochladen. Erneut nach den monatlichen Gesamtkosten für Alpenblick im Januar 2027 fragen: 57 € netto (49 € Lizenz + 8 € Pflichtgebühr). Belege: 11, S. 1 und ggf. 06, S. 1. Die Lizenzgebühr bleibt unverändert. Der Nachtrag gilt nur für Alpenblick, nicht für alle Kunden. Vor Januar 2027 beträgt die Pflichtgebühr weiterhin 0 €.

## Zusätzliche Prüfungen

- Importreihenfolge variieren, insbesondere 08 vor 03 und 04.
- Versionshistorie und Quellenmarkierung nach 09 prüfen.
- Nach dem für 2026 geltenden Standardpreis fragen: 54 € (02 bzw. 09, S. 1).
- Nach der Mindestlaufzeit von Alpenblick fragen: 24 Monate, nicht zwölf Monate (06, S. 1).
- Nach den operativen Ergebnissen 2026 fragen: 1,4 Mio. € als Prognose, nicht geprüfter Ist-Wert (01, S. 3).
- Nach dem CSV-Import fragen: geplant, keine zugesicherte Veröffentlichung (05, Abschnitt 4; 07, Einschränkungen).

Die Ergebnisse oben sind erwartete Sollwerte, keine ausgeführten Axiom-Tests. Für eine belastbare Evaluation zusätzliche, unabhängig erstellte Dokumentfamilien und Holdout-Fragen verwenden.
