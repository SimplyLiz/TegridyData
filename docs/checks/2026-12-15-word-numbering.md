# „§ 1“ und „a)“ gegen Word

Stand: 2026-12-15 · Microsoft Word 16 (Mac) · 9 fremde Word-Dateien, 7 selbst gebaute Prüfdateien

**Ergebnis:** Nach einer Korrektur zeigt die App keine falsche Nummer mehr. „a)“ stimmt auch in fremden Dateien. Automatisches „§ 1“ kam in keiner fremden Datei vor und ist nur an selbst gebauten geprüft.

Verglichen wurde wie in [echte-vertraege](2026-12-15-echte-vertraege.md), Abschnitt „Nummern aus Word“: Absatz für Absatz die von Word angezeigte Nummer gegen den Text der App. Bei Aufzählungspunkten zählt „-“ als gleich.

## Fremde Dateien

| Datei | Absätze mit Text | Nummern gleich | Punkte | Abweichungen |
|---|---|---|---|---|
| [Vereinssatzung](https://www.mv-justiz.de/static/MVJ/Gerichte/Amtsgerichte/Amtsgericht%20Neubrandenburg/Service/Vordrucke/Mustersatzung%20Wordvorlage.docx) (AG Neubrandenburg), „(1)“, 15-mal „a)“ | 100 | 63 | 12 | 0 |
| [Gemeindeordnung](https://so.ch/fileadmin/internet/vwd/vwd-agem/doc/GO_EG_August_2025.docx) (Kanton Solothurn), 7-mal „a)“ | 341 | 7 | 0 | 0 |
| [GbR-Vertrag](https://www.ihk.de/blueprint/servlet/resource/blob/4352616/4cfd77c93a1390e97df873e34a00fb68/muster-gruendungsvertrag-einer-bgb-gesellschaft-stand-01-02-2024--data.docx) (IHK), „I.“, „1.“, 2-mal „a)“ | 92 | 22 | 5 | 0 |
| [Bürgerstiftung](https://rpk.baden-wuerttemberg.de/fileadmin/RP-Internet/Karlsruhe/Abteilung_1/Referat_14/_DocumentLibraries/Muster/260807-Mustersatzung_B%C3%BCrgerstiftung.docx) (RP Karlsruhe), 33-mal „a.“, „(1)“ | 149 | 38 | 8 | 0 |
| [Kooperationsvertrag](https://www.umh.de/fileadmin/Dokumente/Dokumente/Recht_Forschung/Muster_Kooperationsvertrag_Uni_deutsch.docx) (Uni Halle), „2.4“ | 77 | 5 | 0 | 0, vorher 5-mal „-“ |
| [Hochschulgruppe](https://www.hs-duesseldorf.de/hochschule/hochschulleben/hochschulgruppen/Documents/Mustersatzung_unkommentiert.docx) (HS Düsseldorf), „(1)“, „1.“ | 55 | 32 | 0 | 0 |
| [FuE-Vertrag](https://www.uni-saarland.de/fileadmin/upload/dezernat/ft/Vertr%C3%A4ge/2024_04_16_Forschungs-u.Entwicklungsvertrag_clean.docx) (Uni Saarland), „(1)“ | 102 | 34 | 11 | 0 |
| [LEAP-Satzung](https://www.ihk.de/blueprint/servlet/resource/blob/5351016/84d0ac627851dc727b6c60c1bfa7d44e/mustersatzung-leap-data.docx) (IHK), nur Punkte | 77 | 0 | 10 | 0 |
| [AVV Asset Deal](https://datenschutz.sachsen-anhalt.de/fileadmin/Bibliothek/Landesaemter/LfD/Informationen/Materialien/KMU/Muster_AVV_Asset_Deal.docx) (LfD Sachsen-Anhalt), ohne Listen | 147 | 0 | 0 | 0 |

Kein Absatz fehlt. Einen meldete der Vergleich, weil Word ein Symbolzeichen per Skript als „(“ ausgibt.

## Selbst gebaute Dateien
Per Skript erzeugt, in Word geöffnet und gespeichert, dann verglichen. Jede gibt es im Kompatibilitätsmodus 15 und 12, die Ergebnisse sind gleich. Die Zahlen gelten je Modus.

| Datei | Nummern | gleich | „-“ statt Nummer |
|---|---|---|---|
| § 1 / (1) / a) / aa) / i. mit Neubeginn, Zwischentext, leeren Absätzen und Tabelle | 44 | 44 | 0 |
| § und a) aus getrennten Listen, a) je § neu, einmal ab e) | 24 | 22 | 2 |
| 56 kleine und 30 große Buchstaben, römisch bis 51, „01.“, Ordnungszahl | 153 | 151 | 2 |
| Start bei c) und § 5, I. A. 1. a) (a), § über Teile hinweg | 39 | 39 | 0 |
| § 1 / (1) / a) über Formatvorlagen | 19 | 19 | 0 |
| Übersprungene Ebenen | 34 | 29 | 5 |
| Übersprungene Ebenen in neu gestarteten Listen | 35 | 13 | 22 |
| **Summe** | **348** | **317** | **31** |

## Behobener Fehler
Folgt auf „§ 1“ direkt „a)“, zählt Word die übersprungene Ebene mit ihrem Startwert mit. Der nächste Absatz heißt deshalb „(2)“, die App schrieb „(1)“. Enthält die Nummer die übersprungene Ebene selbst, schrieb die App „-“. Beides folgt jetzt Word. Der Vertrag aus Halle bestätigt die Regel: Auf getipptes „2.3“ folgt dort automatisches „2.4“, die Ebene „2“ gibt es nicht als Absatz.

Die App liest bereits importierte Dateien nicht von selbst neu ein, sie behalten die alten Nummern. Neue Texte tragen die Parser-Kennung `docx-2`.

## Wo bewusst „-“ steht
- **Sprung in einer neu gestarteten Liste (27):** Word verrechnet den Neustart je nach Liste anders, eine sichere Regel ist nicht belegt.
- **Zurück zu einer früheren Liste (2):** Word zählte hier die neuere weiter.
- **Ordnungszahlen (2):** Word zeigte „1st“, die Schreibweise hängt von der Sprache ab.

## Nicht geprüft
- Automatisches „§ 1“ in einer fremden Datei. Die Muster mit „§“ haben es von Hand getippt.
- Word für Windows, ältere Word-Versionen und Dateien aus LibreOffice oder Google Docs.
- Listen, die jemand in der Word-Oberfläche anlegt und neu beginnt, jenseits der fremden Dateien oben.
- Nummern in Fußnoten und bei Änderungsverfolgung.
