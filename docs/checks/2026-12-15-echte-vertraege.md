# Prüfung mit echten Verträgen

Stand: 2026-12-15 · Code: `b3063f7` · bge-m3, Antwortmodell `fundstellen`

**Ergebnis:** Alle 92 Listenabsätze aus drei Word-Verträgen stimmen mit Word überein. Bei Fragen nach einer bestimmten Nummer erreichte § 7 des IT-KV das Antwortmodell nicht. Das ist behoben, bei langen Abschnitten kommt aber oft nur der Anfang an.

## Dokumente
Nicht im Repo, weil es fremde Texte sind.

| Dokument | Art | Passagen |
|---|---|---|
| [IT-KV 2026](https://www.gpa.at/content/dam/gpa/downloads/kollektivvertrag/elektro,-it,-telekom/it/2026/Kollektivvertrag_IT_2026.pdf) (GPA) | PDF, 32 Seiten, zweispaltig | 136 |
| [EVB-IT-Dienstvertrag](https://www.helmholtz.de/fileadmin/user_upload/05_Dienstvertrag_V2.0_word_01010.docx) (Helmholtz) | DOCX | 52 |
| [Arbeitsvertrag Handelsangestellte](https://wko.at/ktn/handel/handelangestellte-arbeitsvertrag-muster-1.docx) (WKO) | DOCX | 19 |
| [Arbeitsvertrag Handelsarbeiter](https://wko.at/ktn/handel/handelarbeiter-arbeitsvertrag-muster-1.docx) (WKO) | DOCX | 19 |

## Nummern aus Word
Microsoft Word hat per AppleScript zu jedem Absatz die angezeigte Nummer ausgegeben (`list string of list format`). Verglichen wurde mit dem Text, den die App gespeichert hat.

| Dokument | Listenabsätze | Abweichungen |
|---|---|---|
| EVB-IT-Dienstvertrag, „1“ bis „4.1.6“ über Formatvorlagen | 38 | 0 |
| Handelsangestellte, „1.“ bis „13.“ und Aufzählungen | 27 | 0 |
| Handelsarbeiter, „1.“ bis „13.“ und Aufzählungen | 27 | 0 |

- Als gleich zählt bei Aufzählungspunkten und Kästchen aus Word-Listen das „-“ der App. Dass es ein Ankreuzkästchen war, geht dabei verloren.
- Kein Absatz fehlt. Vier meldete der Vergleich zunächst als fehlend: Word gibt das Symbolzeichen am Anfang per Skript als „(“ aus, die App richtig als „⇒“.
- **Nicht geprüft:** automatisch erzeugte „§ 1“ und „a)“. Sie kommen in diesen Word-Dateien nicht vor.

## Belege
Je ein Beleg in DOCX und PDF wurde in Chromium angeklickt. Beide öffnen die richtige Stelle, die Markierung sitzt auch im zweispaltigen PDF.

## Fragen nach Nummern
Rang der gesuchten Passage unter 226. Das Modell bekommt 10 Vektortreffer und bis zu 3 Stichworttreffer.

| Frage | Vektor | Stichwort | Platz beim Modell |
|---|---|---|---|
| Was steht in § 7 des IT-KV? | 118 | 7 | fehlt |
| Was steht in Nummer 4.1.3 des EVB-IT-Vertrags? | 43 | 2 | 11 |
| Was regelt Nummer 13.2 im EVB-IT-Dienstvertrag? | 9 | 1 | 9 |
| Was steht in Punkt 13 des Arbeitsvertrags? | 1 | 1 | 1 |
| Wie hoch ist die Reisekostenvergütung im EVB-IT-Vertrag? (Vergleich ohne Nummer) | 2 | 52 | 2 |

**Warum § 7 fehlt:** „steht“ ist kein Stoppwort und kommt in nur 6 der 226 Passagen vor. Bei bm25 wiegt es deshalb ähnlich schwer wie „§ 7“ (4 Passagen). Auf den Rängen 2 bis 6 liegen fünf Passagen mit „steht“, aber ohne „§ 7“. Auf Rang 1 liegt eine Passage, die § 7 einer anderen Vorschrift nennt.

**Vorschlag, inzwischen umgesetzt (siehe Nachtrag):** Passagen mit der genauen Kennung aus der Frage bei den Stichworttreffern nach vorn ziehen. Verweise und Inhaltsverzeichnisse enthalten die Kennung auch, eine Überschrift mit ihr sollte deshalb vorgehen. Danach mit `pnpm versuch:stichworte` nachmessen. „steht“ als Stoppwort behebt nur diese eine Formulierung.

### Nachtrag: Abschnittsnummern gehen vor
Seit `src/search/section-numbers.ts` stehen bei Fragen nach „§ 7“, „4.1.3“ oder „Punkt 13“ unter den Stichworttreffern zuerst die Passagen, in denen der Abschnitt beginnt. Danach kommen Passagen mit der Nummer im Überschriftenpfad, dann Erwähnungen und Inhaltsverzeichnisse. Gemessen an derselben Datenbank:

| Frage | Stichwort vorher | nachher | Platz beim Modell |
|---|---|---|---|
| Was steht in § 7 des IT-KV? | 7 | 1 | 11 (vorher: fehlt) |
| Was steht in Nummer 4.1.3 des EVB-IT-Vertrags? | 2 | 1 | 11 |
| Was regelt Nummer 13.2 im EVB-IT-Dienstvertrag? | 1 | 1 | 9 |
| Was steht in Punkt 13 des Arbeitsvertrags? | 1 | 1 | 1 |
| Was regelt § 5 / § 8 / § 9 / § 12 / § 15 im IT-KV? (neu) | 1 / 3 / 2 / 1 / 12 | je 1 | 11 / 11 / 11 / 1 / 11 |

**Noch offen:** Das Modell bekommt oft nur den Anfang des Abschnitts. Im PDF gibt es keinen Überschriftenpfad, deshalb gehören die folgenden Passagen für die Suche nicht erkennbar dazu. In der Trefferpassage stehen von § 7 599 von 1.042 Zeichen, von § 5 132 von 6.544, von § 8 290 von 5.530 und von § 9 61 von 5.797.

## Weitere Beobachtungen
- **Falscher Vorschlag „neue Fassung“:** Der Arbeitervertrag wird als neue Fassung des Angestelltenvertrags vorgeschlagen. Beide folgen demselben Muster, sind aber verschiedene Verträge.
- **Sichtbare Markdown-Zeichen:** In der DOCX-Ansicht steht „## 3.4 Leistungen …“.
- **Anzeige:** `fundstellen` zeigt nur die ersten 3 Treffer. Stichworttreffer ab Platz 11 sieht man in der App deshalb nicht, solange die Vektorsuche läuft.

## Grenzen
Vier Dokumente und fünf Fragen, von Hand ausgewählt. Das zeigt einzelne Fehler, aber keine Trefferquote.
