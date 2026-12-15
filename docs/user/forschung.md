# Forschungsfrage

[← README](../../README.md)

> **Verringert gut strukturiertes Wissen den Leistungsabstand zwischen kleinen und großen Sprachmodellen?**

Das ist ein Vorhaben für die Zeit nach dem Prototyp. **Ergebnisse gibt es noch nicht.**

## Worum es geht
Bei normaler Dokumentensuche muss das Modell in einem Schritt lesen, Geltungsbereiche unterscheiden, Widersprüche bemerken und formulieren. Axiom soll einen Teil davon vorab erledigen: Aussagen, Belege und Widersprüche liegen dann schon geprüft vor.

**Hypothese:** Kleine Modelle profitieren davon stärker als große, weil ihnen gerade diese Schritte schwerer fallen.

Stimmt das, ließe sich anspruchsvolles Unternehmenswissen eher auf eigener Hardware nutzen, mit weniger Kosten und ohne Daten abzugeben.

## Versuchsplan
Jedes Modell beantwortet dieselben Fragen in drei Varianten:

| Variante | Das Modell bekommt |
|---|---|
| A | alle Dokumente |
| B | die gefundenen Passagen |
| C | die gefundenen Passagen mit Aussagen, Gegenstellen und Wissenszustand |

Entscheidend ist nicht, ob C besser ist als B, sondern **ob der Abstand zwischen kleinem und großem Modell von B zu C schrumpft**.

Gemessen werden richtige Antworten, erkannte und erfundene Widersprüche, richtige Enthaltungen, gestützte Zitate sowie Kosten und Dauer, auch die des Imports.

## Was das Ergebnis verfälschen würde
- **Wer bereitet das Wissen auf?** Macht das ein großes Modell, steckt dessen Leistung schon in C. Deshalb zwei getrennte Versuche: einmal bereitet für alle dasselbe Modell auf, einmal jedes für sich.
- **Mehr Kontext statt besserer Struktur:** B und C bekommen dieselbe Obergrenze an Tokens.
- **Deckeneffekt:** Löst das große Modell fast alles, schrumpft der Abstand von allein. Es braucht schwerere Fälle.
- **Zu wenige Fälle:** 60 Fragen reichen dafür nicht. Nötig sind mehr Fälle, mehrere Läufe, ein fremder Dokumentbestand und ein unabhängiger Richter.

## Wann die Hypothese widerlegt ist
Wenn der Abstand in C gleich bleibt oder wächst, oder wenn er nur schrumpft, weil das große Modell schlechter wird. Auch das wäre ein brauchbares Ergebnis.

## Was schon da ist
Austauschbare Modelle, Testfälle mit Belegstellen und der Messaufbau für A und B. Es fehlen Variante C, ein größerer Testbestand und die Messung mit weiteren Modellen.
