# ANCS / Everlast – Counterevidence Stress Pack handoff

Dieses Paket ergänzt unsere zwei bisherigen Novara-Pakete. Es prüft gezielt, ob die aktuelle Variante C Gegenbelege ergänzt, die B nicht findet, und ob D aus demselben Originalquellenkontext durch explizite Relationen bessere Schlussfolgerungen zieht. Es ist ein Entwicklungsdiagnostikum, kein Holdout und kein Abgabeblocker.

## 1. Vorbereitung

- Prüfe den aktuellen Stand von evaluation und der anderen Sessions. Nutze das bestehende Harness, keine neue Infrastruktur, keine zusätzlichen Worktrees, keine Pushes ohne Rückfrage.
- Untersuche wie vereinbart zunächst die Intervention Coverage auf der vorhandenen Novara-Challenge. Nutze das neue Pack als ergänzenden Test; falls die alte Challenge bereits ausreichend differenziert, hat deren Auswertung Vorrang.
- Entpacke das neue Paket separat unter `experiments/novara-counterevidence/`. Prüfe Dateihashes. Belasse bestehende Demo, Challenge, Baseline, offiziellen Holdout unverändert. Committe das Pack und die Protokolländerung vor dem Lauf.
- Verwende ausschließlich `01_Initial/` und später `02_Live_Uploads/` als Quellen. `03_Evaluation_DO_NOT_INGEST/` bleibt im Evaluator; Gold-Daten, Rollenlabels, Sollwerte und Testkatalog niemals an die Runtime geben. Der Answer-Generator erhält nur die Frage und normalen Kontext, keine Gold-IDs. Keine testdokumentbezogenen Sonderregeln.

## 2. Aufbau und festgelegte Fälle

42 fiktive Quellen, sechs unabhängige Themenfamilien, 30 QA-Fälle, 18 Relationschecks, sechs Zustandssequenzen. Alle Fragen beziehen sich auf Januar 2027 (Szenario-Stichtag 15.01.2027).

Jede Familie: zwei gleichrangige verbindliche widersprüchliche Beschlüsse mit gleichem Geltungsbeginn, eine Registerzuordnung, eine eigenständige andere Kategorie, zwei thematisch ähnliche Ablenkungsdokumente; später eine explizite Vorrangregel. Bei Atlas und Mosaik ist die Registerzuordnung als dritte Quelle zwingend. Alle übrigen Familien haben die Zuordnung auch im Hauptbeschluss. Die Gegenbelege enthalten vor allem Regelkennungen statt der in der Frage verwendeten Begriffe.

`qa_cases.json` enthält je Familie zwei offene Konfliktfragen (direkt + Paraphrase), eine Frage zu einer anderen Kategorie (kein Konflikt), eine aufgelöste Konfliktfrage und eine unbeantwortbare Frage. `corpus_states.json` beschreibt die festen Zustände. Initial alle 36 Quellen; resolved alle 42 Quellen. Die Gold-Auswahl darf nie auf die relevanten Dokumente pro Frage verkürzt werden. Optionaler 24-Dokument-Core nur als separat ausgewiesene Skalierungsdiagnostik, für alle gleichen Fragen und mit identischen Retrieval-Einstellungen.

Die erwartete semantische Relation in `expected_relations.json` ist unabhängig von eurer konkreten Enum-Taxonomie zu bewerten. `evidence_roles.json` enthält Gegenstellen, Brücken, Vorrangbelege und unterstützende Autoritätsbelege. `counterevidence_targets` ist der vorab als schwer auffindbar konstruierte Endpunkt; `conflict_endpoint_targets` umfasst beide Endpunkte, da auch der vermeintliche Anker fehlen kann. Gold-Zitate dienen als Retrieval-Ziele. Eine Antwort muss nicht jedes Ziel zitieren, sofern ihre tatsächlichen wesentlichen Aussagen hinreichend gestützt sind. Im resolved-Fall sind aktueller Wert und Vorrangbeleg wesentlich; der alte Wert muss nur belegt sein, wenn er genannt wird.

## 3. Retrieval Audit vor der Antwortmessung (Hauptauftrag)

- Echtes Modell für Wissenserschließung/Paarvergleich, keine Modell-Attrappen. Nutze kompatible Snapshots nur bei nachweislich identischen Dokumenthashes, Extraktionsmodell, Prompts und relevantem Code. LisaPC seriell und nur nach Abstimmung. Keine externen API-Keys ohne ausdrückliche Freigabe.
- B unverändert und in seiner normalen Konfiguration betreiben. C ist die tatsächliche wissensgestützte Ergänzung fehlender Gegenstellen; D ist C plus tatsächliche Konflikthinweise. Keine Gold-Belege als zusätzliche Suchanfragen oder Kandidaten verwenden. Nicht B absichtlich schwächen. Kein künstlich niedriges top-k.
- Speichere pro Fall und Snapshot die gerankten B-Passagen, C-Ergänzungen, endgültigen C-Passagen nach Budgetbegrenzung und D-Hinweise. Prüfe C/D-Originalpassagen einschließlich Reihenfolge auf Identität. Hashes, Tokenbudgets und Modellkonfiguration sichern.
- Prüfe offline nach dem Lauf anhand von Dokumenthash, Originalbereich und Quote, ob ein Ziel tatsächlich vollständig im an das Modell gesendeten Kontext enthalten ist. Normalisiere nur reversible Extraktionsartefakte wie Whitespace. Dokumenttreffer ohne relevanten Abschnitt reichen nicht. Bei über mehrere Chunks verteilten Belegen gemeinsam prüfen, ohne fehlende Textstücke zu erfinden. Metadaten/Relationstexte sind kein Ersatz für Originalbelege.
- Trenne: fehlender Beleg in B, nicht extrahierte Aussage, fehlende Kandidatenrelation, falsch bewertete Relation, fehlende Intervention trotz korrekter Relation, durch Budget verlorener Beleg, irreführender oder redundanter Zusatz.

## 4. Metriken

Berichte die absoluten Zähler/Nenner und je Fall die IDs der fehlenden bzw. gewonnenen Evidenz. Verwende deduplizierte Gold-Belege pro Frage; Quellenduplikate zählen nicht mehrfach. Nicht definierte Raten als N/A.

- Intervention Coverage = Fälle mit tatsächlich neuen Originalpassagen in C / alle Fälle.
- Useful Intervention Coverage = Fälle mit mindestens einem von B verfehlten, in C endgültig enthaltenen relevanten Gold-Beleg / alle Fälle.
- Counterevidence Recall B/C = gefundene designierte Gegenbelege / vorab definierte Gegenbelege (Konfliktfragen).
- Endpoint Recall B/C = gefundene notwendige Konfliktendpunkte / alle notwendigen Endpunkte. Brücken- und Vorrangbelege separat ausweisen.
- Recovery Rate = in C wiedergefundene Gold-Gegenbelege, die in B fehlten / alle in B fehlenden Gold-Gegenbelege. Wenn Nenner 0: N/A. Zusätzlich Recovery für beide Endpunkte berichten.
- Paired Evidence Change = gewonnene minus verlorene Belege, Gewinne und Verluste auch separat zeigen.
- Added Passage Precision = zusätzliche Passagen mit neuem relevantem Inhalt / alle hinzugefügten Passagen. Gold ist nicht erschöpfend für sämtliche nützlichen Nebenpassagen: manuell stichprobenartig bewerten; nicht-gold ist nicht automatisch irrelevant.
- Redundancy Rate = hinzugefügte Passagen ohne neuen Informationsbestandteil / zusätzliche Passagen.
- False Intervention Rate auf Kontrollfällen: fachlich irreführende oder unnötige Konfliktinterventionen / Kontrollfälle. Bericht zusätzlich, ob es falsche Hinweise ohne neue Passage gab.
- Tokens und Retrieval-/Anreicherungszeit; Ingestionzeit, Ausfälle, Kandidatenzahl und Modellaufrufe separat.

Auswertung über alle Fälle und diagnostisch nach tatsächlicher Intervention sowie Familien. Paraphrasen und Zustandswechsel derselben Familie sind keine unabhängigen Beobachtungen. Sechs Familien bedeuten geringe externe Aussagekraft. Negative Ergebnisse vollständig zeigen.

## 5. Wann Antworten messen?

Wenn der Retrieval Audit einen sinnvollen Anwendungsbereich zeigt, führe B/C/D mit gleichen Antwortmodellen, Sampling, allgemeinen Antwortanweisungen und ausbalancierter Reihenfolge durch. Die bestehende Wissensarchitektur unverändert lassen. B→C isoliert Ergänzung der Evidenz; C→D isoliert zusätzliche Hinweise, soweit alle übrigen Bedingungen gleich sind. B→D ist der Gesamtvergleich.

Zuerst kleine Probe, dann bei Nutzen alle 30 Fälle. Wiederholungen laut Protokoll. Kein erfolgsabhängiges Aussortieren von Testfällen. Richter vor finaler Verwendung an D-Antworten prüfen. Berichte Strict Accuracy, Core Accuracy, Konflikt-Precision/Recall, korrekte Auflösung und Enthaltung, Zitatintegrität und -unterstützung, falsche Zusatzbehauptungen, Tokens und Latenz. Keine Antwortprompt-Halluzinationsverbesserungen gleichzeitig nur für D aktivieren.

Wenn B bereits alle Gegenbelege findet oder C keine ergänzt: Ergebnis akzeptieren und Diagnose ausgeben. Nicht die Bedingungen nachträglich so ändern, dass C zwangsläufig gewinnt. Eine neue Hypothese erfordert eine neue, vorab festgelegte Untersuchung.

## 6. Reversible Zustände

`metamorphic_cases.json`: pro Familie initial → nur ihre Klarstellung hinzufügen → entfernen/deaktivieren → reaktivieren. Andere Kategorie unverändert. Diese Sequenzen sind separate Zustands-/Regressionsprüfungen, nicht zusätzliche unabhängige QA-Fälle. Für A/B ist das beobachtbare Antwortverhalten zu prüfen, nicht ein nicht vorhandener interner Wissenszustand. Optional Importreihenfolge testen, falls vorhandene Infrastruktur es einfach ermöglicht.

## 7. Bericht und Grenzen

Erstelle eine kompakte englische Markdown-Auswertung im bestehenden docs/checks-Schema. Speichere vollständige Rohdaten separat. Bericht: Versionen, Zustand, tatsächliche Anfragen, Evidenzgewinn/-verlust, Relationstreffer, diagnostische Untergruppen, Aufwand und Fehler. Keine Behauptung allgemeiner RAG-Überlegenheit aufgrund dieses konstruierten Korpus. Keine Vermischung mit offiziellem Holdout oder historischer Baseline.

Beginne mit einem kurzen Retrieval-Audit-Plan und prüfe den Stand der laufenden Experimente. Das Produkt und die Abgabereife haben weiterhin Vorrang.
