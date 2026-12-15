# Phase 3: Wissen

Stand: 2026-12-15, im Bau. Setzt 5.3 und 5.4 des Plans um. Entwickelt wird mit Qwen auf LisaPC, Claude kommt später über dieselbe Schnittstelle.

## Bausteine
| Ort | Aufgabe |
|---|---|
| `src/model/structured.ts` | `StructuredModel`: Systemprompt, Nutzertext und zod-Schema hinein, geprüftes Objekt und Verbrauch heraus |
| `src/import/match.ts` | Abgleich zweier Fassungen: welche Passage wortgleich unter demselben Überschriftenpfad in der anderen steht und wo. Unabhängig von Passagengrenzen, deshalb bleibt `splitPassages` unverändert |
| `src/claims/extract.ts` | Schritt 5: Passage → Aussagen mit wörtlichem Beleg. Ohne Datenbank |
| `src/claims/relate.ts` | Schritt 6: Kandidatenpaare → Relationen samt Gegenprüfung. Ohne Datenbank |
| `src/claims/candidates.ts` | Auswahl der Kandidatenpaare und der Stellen, die einen Konflikt klären könnten. Reine Funktionen, entscheiden nichts |
| `src/claims/state.ts` | Zustand aus Relationen und Entscheidungen. Reine Funktion |
| `src/store/claims.ts` | Speichern und Lesen, nimmt dieselbe Datenbankverbindung wie `Store` |

Scheitert Schritt 5 oder 6, bleibt das Dokument durchsuchbar. Deshalb hat das Erschließen einen eigenen Lauf (`knowledge_run`) und ändert nichts an `import_run`.

## Aussage
| Feld | Bedeutung |
|---|---|
| `subject`, `attribute` | Gegenstand und Merkmal, „Wartungsvertrag Basis“, „Preis“ |
| `value`, `unit` | Wert wie im Text und Einheit oder null |
| `basis` | Bezugsgröße des Werts oder null: „netto“, „je Monat“, „bei 35 °C“ |
| `negated` | Aussage ist verneint |
| `modality` | `gilt`, `vorgeschlagen`, `abgelehnt`, `hypothetisch` |
| `scope` | Geltungsbereich oder null: „Neukunden“, „Österreich“ |
| `period` | Zeitraum wie im Text oder null |
| `start`, `end` | wörtliche Belegstelle im Dokumenttext, UTF-16, Ende exklusiv |
| `supported` | `ja`, `nein`, `ungeprüft` |

`basis` ergänzt den Plan. Anlass ist die Messung: Brutto und netto oder je Stunde und je Jahr galten als Widerspruch. Ob zwei Werte mit verschiedener Bezugsgröße zusammenpassen, entscheidet der Paarvergleich, nicht ein Wortabgleich. Fehlt eine Angabe, steht null. Geraten wird nie.

## Routen
Typen: `src/shared/knowledge.ts`.

| Route | Wirkung |
|---|---|
| `GET /api/notebooks/:id/knowledge` | `KnowledgeView`. Die Oberfläche fragt erneut, solange ein Lauf `wartet` oder `laeuft` |
| `GET /api/versions/:id/diff` | `KnowledgeDiffView` |
| `POST /api/versions/:id/knowledge/retry` | gescheiterten Lauf fortsetzen |
| `POST /api/notebooks/:id/decisions` | `DecisionRequest`, antwortet mit `KnowledgeView` |
| `POST /api/decisions/:id/confirm` | `{ knownRelationIds }`: gilt trotz neuer Relation weiter, antwortet mit `KnowledgeView` |
| `DELETE /api/decisions/:id` | widerrufen, antwortet mit `KnowledgeView` |

`AnswerView.knowledge` trägt die Konflikte einer Antwort und ob sie überholt ist.

**Entscheidungen wandern nicht mit.** Wird eine Aussage neu erschlossen, gilt die frühere Entscheidung nicht automatisch für die neue. Sie erscheint mit alter und neuer Aussage zum Prüfen, der Nutzer bestätigt sie erneut. Eine automatische Zuordnung ist zurückgestellt.

## Regeln
- Das Modell liefert das Zitat, die Position bestimmt der Code. Kommt das Zitat nicht genau einmal in der Passage vor, wird die Aussage verworfen und gezählt. Andere Leerräume und Anführungszeichen sind erlaubt (`locateQuote`), gespeichert wird immer der Wortlaut des Dokuments.
- Schemas im Prompt erzwingen nichts: LisaPC hielt die Form ein, ignorierte aber `maxLength`. Jede Ausgabe läuft durch zod.
- Dokumente sind Inhalt, nie Anweisung.
- Verbrauch und Dauer werden je Lauf gespeichert, getrennt von den Kosten der Frage.
- Prompts enthalten keine Beispiele aus `evals/`. Sonst misst die Messung sie mit.

## Fehlerklassen für Variante C
Aus der Messung A gegen B, jeweils als allgemeine Klasse und nicht als Regel für den Einzelfall:
- umgerechnete oder abgeleitete Zahlen
- verschiedene Bezugsgrößen und Einheiten
- verschiedene Geltungsbereiche und Zeiträume
- andere Worte für dasselbe
- Ablösung ohne Belegstelle

## Messung
C ist B plus Konfliktlogik. Aussagen als zusätzlicher Suchweg sind ein Einzelvergleich innerhalb von C. Baseline A und B ist der eingefrorene Lauf in `docs/checks/`. Eine Änderung an Suche, Zerlegung oder Antwort-Prompt macht sie ungültig. Eine gezielte Suche nach Gegenbelegen als eigene Schleife bleibt laut Plan außen vor.
