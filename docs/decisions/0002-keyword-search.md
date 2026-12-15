# 0002: Stichwortsuche mit deutschen Wortstämmen, als Ergänzung statt als Mischung

Stand: 2026-12-15 · Entschieden nach Messung, weicht von Plan 5.2 ab

**Entscheidung:** Die Stichwortsuche bekommt einen FTS5-Index mit `unicode61`. Deutsche Wortstämme bildet TypeScript vor dem Indexieren und vor dem Suchen. Kennungen wie „KZ-12“ und Paragrafen wie „§ 7“ werden als feste Wortfolge gesucht. Kein Trigramm-Index.

**Zusammenspiel:** Die 10 besten Passagen nach Vektor bleiben immer erhalten. Bis zu 3 Stichworttreffer, die dort fehlen, kommen dahinter. Der Recall kann dadurch gegenüber der reinen Vektorsuche nicht sinken, Claude bekommt aber bis zu 3 Passagen mehr. Ob die Ergänzung etwas bringt, ist nicht gezeigt: Auf den Entwicklungsfällen fehlt nur eine Belegstelle unter den ersten 10. Fallen die Embeddings aus, bestimmen die Stichwörter allein die Reihenfolge.

**Verworfen:** Gleichberechtigte Reciprocal Rank Fusion, wie in Plan 5.2 vorgesehen, hat die Ergebnisse auf den Entwicklungsfällen verschlechtert: Unter den ersten 10 Passagen, die Claude bekommt, stehen 68 statt 75 von 76 Belegstellen.

## Versuch 3

Gemessen am 2026-12-15 mit bge-m3 auf denselben Entwicklungsfällen wie in 0001: 132 Passagen, 76 Belegstellen in 36 Fällen. Alle Wege bekommen Titel, Überschriftenpfad und Text, Stoppwörter der Frage fallen überall weg. Sortiert wird nach bm25, gemischt mit k = 60 über die ganzen Rangfolgen. Wiederholbar mit `pnpm versuch:stichworte`, Rohdaten in `experiments/keywords/results/`.

Gefundene Belegstellen unter den ersten k:

| Suche | 1 | 3 | 5 | 10 | 20 | MRR |
|---|---|---|---|---|---|---|
| höchstens möglich | 36 | 72 | 76 | 76 | 76 | 1 |
| **nur Vektor** | 35 | 66 | 71 | 75 | 76 | 0,926 |
| **allein** | | | | | | |
| `unicode61`, `remove_diacritics` 0 | 21 | 39 | 42 | 52 | 58 | 0,650 |
| `unicode61`, `remove_diacritics` 1 und 2 | 20 | 39 | 42 | 52 | 58 | 0,636 |
| Wortstämme | 23 | 42 | 48 | 56 | 62 | 0,687 |
| **Wortstämme mit Kennungen (gewählt)** | 23 | 42 | 48 | 58 | 64 | 0,687 |
| Trigramm, ganze Wörter der Frage | 20 | 43 | 45 | 51 | 63 | 0,619 |
| Trigramm, Wörter der Frage zerlegt | 25 | 45 | 54 | 62 | 66 | 0,714 |
| Trigramm auf Wortstämmen | 25 | 43 | 51 | 58 | 65 | 0,707 |
| **gemischt mit Vektor** | | | | | | |
| `unicode61`, `remove_diacritics` 0 | 30 | 50 | 54 | 69 | 72 | 0,786 |
| `unicode61`, `remove_diacritics` 1 und 2 | 30 | 49 | 54 | 69 | 72 | 0,786 |
| Wortstämme | 31 | 52 | 61 | 67 | 72 | 0,813 |
| Wortstämme mit Kennungen | 30 | 54 | 63 | 68 | 72 | 0,799 |
| Trigramm, ganze Wörter der Frage | 31 | 50 | 57 | 68 | 73 | 0,806 |
| Trigramm, Wörter der Frage zerlegt | 30 | 57 | 63 | 70 | 74 | 0,832 |
| Trigramm auf Wortstämmen | 35 | 55 | 63 | 69 | 74 | 0,878 |

### Die Mischung schadet auf diesen Fällen
- Keine der Mischungen erreicht bei k = 1 bis 20 mehr Belegstellen als die Vektorsuche allein. Bei k = 5 hat die Mischung mit dem gewählten Index in einem Fall mehr Belege und in acht Fällen weniger (Vorzeichentest, p = 0,04). Bei den anderen Indizes liegt p zwischen 0,001 und 0,02. Die Werte sind nicht für mehrfaches Testen korrigiert, die Richtung ist überall gleich.
- Die Ursache: Viele Fragen benutzen andere Wörter als der Beleg. Dann fehlt er in der Stichwortliste. Bei k = 60 schlägt eine Passage, die in beiden Listen auf Platz 60 steht, einen Beleg, der nur bei den Vektoren auf Platz 1 steht.
- Aus den ersten 10 fallen mit dem gewählten Index sieben Belege:

| Beleg | Rang Vektor | Rang gemischt |
|---|---|---|
| `reise-verpflegung-tagesreise/pauschale` | 1 | 50 |
| `urlaub-wartezeit/wartezeit` | 1 | 36 |
| `reise-abrechnungsfrist/ein-monat` | 1 | 12 |
| `preise-standardpreis-geklaert/preis-62` | 4 | 11 |
| `reise-abrechnungsfrist/sechs-wochen` | 5 | 16 |
| `homeoffice-erster-tag/formular` | 6 | 16 |
| `urlaub-teilurlaub/wartezeit` | 8 | 80 |

- Von Rang 6 auf 3 steigen `preise-einrichtung-brutto-netto/netto` und `/nettohinweis`. Keine Belegstelle kommt neu unter die ersten 10.
- Die Plausibilitätsprobe mit dem gewählten Index ändert das Bild nicht, sie mildert den Schaden nur:

| Mischung | 1 | 3 | 5 | 10 | 20 |
|---|---|---|---|---|---|
| k = 10 statt 60 | 30 | 55 | 64 | 72 | 74 |
| nur die ersten 20 jeder Suche | 30 | 55 | 65 | 71 | 75 |
| Vektor zählt doppelt | 33 | 61 | 65 | 69 | 73 |
| erste 20, Vektor zählt doppelt | 33 | 62 | 65 | 73 | 76 |

### Warum Wortstämme und nicht Trigramme
Die Entwicklungsfälle entscheiden das nicht. Allein gesucht liegt das zerlegte Trigramm bei k = 5 um sechs Belegstellen vorn, in sechs Fällen besser und in drei schlechter (p = 0,51). Auch der Vorsprung der Wortstämme vor `unicode61` ohne Stämme ist nicht nachgewiesen (sieben zu zwei Fälle, p = 0,18). Den Ausschlag gibt, was die Verfahren grundsätzlich können:
- Ein Trigramm-Index findet nichts unter drei Zeichen. „§ 12“, „E4“ allein, „54“ oder „IT“ sind damit nicht suchbar. Gerade dafür ist die Stichwortsuche da.
- Wortstämme finden keine Teile von Komposita: „Hotel“ findet „Hotelpreise“ nicht. Das können Trigramme. Solange die Vektorsuche läuft, deckt sie diese Fälle ab.
- `remove_diacritics` macht keinen messbaren Unterschied. Gewählt ist 2, weil es auch Zeichen mit mehreren Akzenten abdeckt.

Der Stemmer ist Snowball für Deutsch, rund 70 Zeilen in `src/search/keywords.ts`. Er stimmt mit dem offiziellen Prüfwortschatz überein (35.053 Wörter), außer bei 18 Formen mit Apostroph, die vorher getrennt werden. Die gepflegte Alternative `@orama/stemmers` bringt 3,5 MB für viele Sprachen mit, `snowball-stemmers` ist seit 2022 unverändert.

## Proben, kein Messwert
Teilenummern, Paragrafen, Namen und Komposita kommen in den Entwicklungsfällen kaum vor. Dazu gibt es zwölf selbst geschriebene Fragen an vier erfundene Dokumente, zwischen den Entwicklungsdokumenten. Rang der gesuchten Passage, „–“ heißt nicht gefunden:

| Probe | Vektor | Wortstämme mit Kennungen | Trigramm zerlegt | Vektor + Wortstämme |
|---|---|---|---|---|
| 3 Teilenummern, fast gleich | 1, 1, 1 | 1, 1, 1 | 1, 1, 1 | 1, 1, 1 |
| 3 Paragrafen | 1, 1, 1 | 1, 1, 1 | 3, –, – | 1, 1, 1 |
| 3 Namen | 1, 3, 2 | 1, 2, 1 | 1, –, 1 | 1, 1, 1 |
| 3 Komposita | 1, 1, 1 | –, –, – | 1, 1, 1 | 19, 1, 1 |

- Die Vektorsuche findet auch hier alles unter den ersten drei. Die Mischung hilft bei zwei Namen und schadet bei einem Kompositum.
- „Yildiz“ für „Yıldız“ fand die Stichwortsuche erst nach einer Korrektur, die auf diese Probe zurückgeht. Das Ergebnis ist deshalb kein unabhängiger Beleg.

## Nachtrag: echte Verträge
Am selben Tag an vier echten Verträgen geprüft (226 Passagen, `docs/checks/2026-12-15-echte-vertraege.md`):
- Die Ergänzung hat in einem Fall geholfen: „Nummer 4.1.3“ liegt bei den Vektoren auf Rang 43, bei den Stichwörtern auf Rang 2 und kommt so auf Platz 11 zum Modell.
- Bei „§ 7“ reicht sie nicht: Vektor Rang 118, Stichwort Rang 7, also nicht unter den 3 Zusatztreffern.
- Anders als bei den drei Paragrafen-Proben oben findet die Vektorsuche diese Nummern nicht unter den ersten 10.

Die Entscheidung bleibt. Nachgezogen: Nennt die Frage eine Abschnittsnummer, stehen Passagen, in denen dieser Abschnitt beginnt, unter den Stichworttreffern vorn. § 7 kommt damit auf Stichwortrang 1. Der gefragte Abschnitt geht außerdem als Ganzes vor den Vektortreffern ans Modell. Auf den Entwicklungsfällen und Proben ändert das keine Zahl (`pnpm versuch:stichworte`, Zeile „Nummer vorn“).

## Grenzen
- Die Vektorsuche findet bei k = 10 schon 75 von 76 Belegstellen. Diese Fälle können kaum zeigen, dass die Stichwortsuche hilft, nur dass sie schadet.
- Die Fragen sind meist bewusst anders formuliert als die Dokumente. Wer wörtlich sucht, wird von der Stichwortsuche besser bedient als hier gemessen.
- 132 Passagen sind wenig. In großen Notebooks mit vielen ähnlichen Teilenummern kann die Vektorsuche schlechter unterscheiden, gemessen ist das nicht.
- Gemessen mit bge-m3. Mit dem OpenAI-Modell auf dem Server muss der Versuch wiederholt werden, bevor die Mischung endgültig verworfen oder eingeschaltet wird.
- Fällt die Vektorsuche aus, findet die Stichwortsuche unter den ersten 10 nur 58 von 76 Belegstellen. Der Status `teilweise` muss das sagen.
