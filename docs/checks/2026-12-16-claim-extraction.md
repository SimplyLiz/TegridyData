# Claim extraction with the development model

As of 2026-12-16 · Qwen4-35B-A3B on the local test machine · 28 development documents, 132 passages, 572 claims, one run · every claim read against its passage by one reader

**Result:** The model finds almost everything. I counted 9 missed statements against 572 extracted claims. Numbers are copied correctly, tables are split correctly, and the one proposal that was voted down is recognised. The fields around the value are the weak part. 140 claims (24 %) carry a defect that can cause a wrong or a missed contradiction. The largest single cause is negation: 53 of 57 negated claims say "not" twice. The search for document-wide conditions is worse than the claims themselves: 34 of 56 conditions do not apply to the whole document, and some of them spread into claims as a wrong scope or period. The output is not ready for conflict detection until negation, period and conditions are fixed.

## Error classes
A claim can have several defects, so the rows do not add up. "Effect" is my judgement from the fields the comparison uses. I did not run the comparison.

| Class | Count | Share of 572 | Effect on conflict detection |
|---|---|---|---|
| Negation stored twice (value or attribute negates, and `negated` is true) | 53 | 9.3 % | Wrong: read literally, the claim says the opposite |
| `negated` set on a value the text affirms | 2 | 0.3 % | Wrong: meaning reversed |
| Period holds a frequency, clock time, deadline, condition or event date | 38 | 6.6 % | Missed or wrong: periods look different although both rules apply now |
| Document date ("Stand") used as period | 14 | 2.4 % | Wrong: an issue date becomes a validity period |
| Wrong scope | 11 | 1.9 % | Missed: the claim looks like it applies to another group |
| Condition, exception or qualifier lost or only in a sibling claim | 9 | 1.6 % | Wrong: the rule looks absolute |
| Reference not resolved ("our", "the new value", device missing) | 8 | 1.4 % | Missed: not comparable across documents |
| Wrong modality | 7 | 1.2 % | Wrong: plan, rejected or replaced value counts as valid |
| The fact sits in subject, attribute or scope instead of value | 6 | 1.0 % | Missed: the value has nothing to compare |
| Content misread | 5 | 0.9 % | Wrong |
| Net not in `basis` | 3 | 0.5 % | Wrong: net and gross look like two prices |
| Rejection stored twice (value "rejected" and modality `abgelehnt`) | 2 | 0.3 % | Wrong: the rejection itself looks rejected |
| End date of a replaced rule missing | 1 | 0.2 % | Wrong: old and new value both look current |
| **Claims with at least one defect above, or a changed contract name (4)** | **140** | **24.5 %** | |
| Unit set and repeated in the value | 19 | 3.3 % | Code can normalise it |
| Amount with the unit only in the value, `unit` null | 17 | 3.0 % | Code can normalise it |
| Scope missing or worded differently from its neighbours | 18 | 3.1 % | Weakens the comparison |
| Valid document period present on some claims, missing on others | 18 | 3.1 % | Weakens the comparison |
| Scope only repeats the subject | 114 | 19.9 % | Cosmetic, but it makes scopes look different |
| Trivial claim (document metadata, small talk) | 63 | 11.0 % | Cosmetic, costs time |
| Value is a sentence or restates the attribute | 20 | 3.5 % | Mostly cosmetic |
| Date without a year | 18 | 3.1 % | The prompt asks for the original wording; the document date must supply the year |
| Word altered or misspelt | 17 | 3.0 % | Cosmetic, except "Basic" (4 claims, counted above) |
| `basis` repeats another field or holds a reason | 16 | 2.8 % | Cosmetic |
| Several values in one claim | 11 | 1.9 % | Mostly cosmetic |
| Overlap with another claim | 9 | 1.6 % | Cosmetic |

223 claims (39 %) have no defect apart from a possible missing year. 154 have only cosmetic defects. 55 have only defects that code can normalise or that weaken the comparison.

## Suspicions from the task
- **Double negation: confirmed.** 53 of 57. Only two negated claims are correct. Two more have the flag on a positive value.
- **Unit repeated in the value: confirmed.** 19 of 47 claims with a unit. The opposite also happens: 17 amounts have no unit at all.
- **Uneven scope: confirmed.** 18 claims. The document period is uneven in another 18.
- **Trivial claims: confirmed.** 63. They are also uneven: one set of minutes yields one claim per attendee, another yields one claim for all, a third yields none.
- **Overlapping claims: mostly refuted.** 9 claims. The bigger problem is the opposite: a rule and its exception are split and nothing links them.

## What is missed?
Nine statements, none of them one of the 70 expected evidence places:

- `wartungsanleitung-kz-12.md`: "Ausgabe 3, Januar 2025" (edition 3). This matters: the service bulletin replaces a value in exactly this edition.
- `servicezeiten.md`: the three checks before calling. The passage returned an empty list.
- `faq-abrechnung.md`: "Die Box bitte zurückschicken lassen" (have the box sent back).
- `rundmail-hotelpreise.txt`: check cancellation terms, ask for the company rate, contact for questions.
- `lieferantenblatt-dp-30.txt`: use a sharp blade.
- Two claims were discarded because the model rephrased the quote (`klarstellung-monitor.txt`, `protokoll-vertriebsrunde-2025-12.md`). The first one says that two decisions with different prices are in the shared folder.

**Good:** greetings, jokes and bare headings mostly gave no claims. Two documents contain text that addresses AI systems and gives them orders. The model did not follow it and made no claim from it.

## What is misinterpreted?
**1. Communicating became dividing** (`urlaubsordnung.md`, 2 claims)
- Source: "Die Personalabteilung teilt den errechneten Anspruch schriftlich mit."
- Claim: `Teilen des errechneten Urlaubsanspruchs bei Teilurlaub · zuständige Stelle = Personalabteilung`
- HR *communicates* the entitlement in writing. The model read "teilt … mit" as "divides".

**2. The wrong table** (`serviceinfo-2026-03.md`)
- Source: "Dieser Wert ersetzt die Angabe von 12 Nm in Abschnitt 4 der Wartungsanleitung, Ausgabe 3. … Die übrigen Werte in der Tabelle bleiben unverändert."
- Claim: `Übrige Werte in der Tabelle der Serviceinfo 03/2026 … · Änderung = bleiben unverändert`
- The table is in the maintenance manual. The bulletin has no table. The claim no longer confirms the other torque values of the manual.

**3. The limit is in the attribute** (`wartungsanleitung-kz-12.md`)
- Source: "Bei Raumtemperaturen über 38 °C darf die KZ-12 nicht betrieben werden."
- Claim: `Kühlzelle KZ-12 · Betrieb bei Raumtemperaturen über 38 °C = NICHT Darf nicht betrieben werden`, period "Bei Raumtemperaturen über 38 °C"
- The data sheet gives `zulässige Umgebungstemperatur = bis 43 °C`. This is a real contradiction (38 against 43 °C). It is hard to see: 38 is not a value, the condition is in the period, and the negation is doubled.

**4. A contract name changed** (`servicezeiten.md`, 4 claims)
- Source: table column "Basis". Claim: `… im Basic-Tarif`. The dispatch guide says "Basis-Vertrag". The same contract now has two names.

## Are negations, conditions and exceptions preserved?
**Negations: recognised, but stored wrongly.** I found no negation that was overlooked. The prompt says the other fields describe *what* is negated. The model writes the negated sentence into the value and also sets the flag.

| Source | Claim | Read literally |
|---|---|---|
| "Monitore geben wir für zu Hause nicht aus" (no monitors for home) | `Ausgabe für zu Hause = NICHT nicht ausgeben, auch nicht leihweise` | Monitors are handed out |
| "höchstens 110 € je Nacht, ohne Frühstück" (without breakfast) | `Enthaltene Leistungen = NICHT ohne Frühstück` | Breakfast is included |
| "Der Aushang … ist überholt" (the notice is outdated) | `Gültigkeit = NICHT überholt` | The notice is still valid |

The notice is the worst case: the text has no "not" at all. The claim revives the replaced 12 o'clock cut-off. Three double negations come from the attribute, for example `Verbot = NICHT Rauchen` (prohibition = not smoking).

**Good:** `Maßgeblicher Zeitpunkt = NICHT der Anruf beim Innendienst` from "nicht der Anruf beim Innendienst" (the phone call does not count). This is the intended form.

**"Only", "from", "at most" survive in most cases.** Good examples:
- "nur mit Begründung auf dem Beleg" became `Voraussetzung für Erstattung = nur mit Begründung auf dem Beleg` (taxi, only with a reason on the receipt).
- "In allen anderen Orten bleibt es bei der Richtlinie" became a separate claim with scope "alle anderen Orte als Hamburg, München und Frankfurt am Main" (all other places keep the old limit).
- "ausschließlich Fachbetrieben" (only specialist companies) and "nur statthaft, wenn …" (only allowed if) are intact.

**Nine qualifiers are lost.** In five of them the exception exists, but only in a sibling claim:
- "Der Urlaub ist zusammenhängend zu gewähren, es sei denn, daß …" (leave is granted in one block unless …). The rule claim is absolute. The exception is the next claim, without a link.
- "Viele Einträge haben keine gültige E-Mail-Adresse" (many entries) became a statement about all entries.
- "höchstens 110 € je Nacht, ohne Frühstück" lost "ohne Frühstück" in the amount claim. The hotel price of 89 € includes breakfast, so the two need this basis.

**Document-wide conditions: 34 of 56 are wrong.** They are spread over 19 of the 28 documents, see the last table. The usual mistake is to take one important rule as a condition for everything.
- `merkblatt-abrechnung.txt`: "Im Vertriebsaußendienst buchen wir bei Fahrten über drei Stunden die 1. Klasse" (field sales, first class) was taken as the scope of the leaflet. Five claims about the expense report then got the scope `Vertriebsaußendienst`. The one-month deadline applies to everybody and contradicts the six weeks in the travel policy. With this scope it looks like a special rule for field sales.
- `wartungsanleitung-kz-12.md`: four of four are ordinary rules, such as pulling the plug.
- **Good:** "Alle Beträge in dieser FAQ sind Nettobeträge" (all amounts are net) and "Beschäftigte der Verwaltung am Standort Kassel" (office staff in Kassel).

## Are proposals and resolutions told apart?
Mostly. Only 9 claims are not `gilt`: 6 proposed, 2 rejected, 1 hypothetical. Resolutions are always `gilt`. Seven modalities are wrong.

**Good and bad in one passage** (`protokoll-vertriebsrunde-2025-12.md`)
- Source: "Mirko schlägt vor, Kunden ab 20 Kühlstellen künftig 15 % Mengenrabatt zu geben. … Der Vorschlag … wurde abgelehnt."
- Claims: `Mengenrabatt bei Norvelt Monitor · Rabattsatz = 15 %`, `vorgeschlagen`; and `Vorschlag zur Anhebung … · Entscheidungsstatus = abgelehnt`, `abgelehnt`
- The 15 % are never presented as valid. But the claim with the number stays an open proposal, and the rejection is in another claim, stored twice.

**A replaced value stays valid** (`protokoll-service-logistik-2026-05.md`)
- Source: "Der Aushang … mit Annahmeschluss 12 Uhr ist überholt, es gilt wieder 14 Uhr" (12 o'clock is outdated, 14:00 applies again)
- Claims: `Annahmeschluss = 12 Uhr`, `gilt`; and `… Frist = 14 Uhr`, `gilt`
- One sentence yields two valid cut-off times.

**A budget is marked as fact** (`protokoll-vertriebsrunde-2025-12.md`)
- Source: "42.000 € Reisekosten eingeplant" (budgeted travel costs). Claim: `Geplante Höhe = 42.000 €`, `gilt`
- The quarterly report has `Ist-Kosten = 47.300 €` (actual costs). Only the attribute keeps plan and actual apart.

**Good:** `beschluss-2026-02-10.md` separates the discarded idea (drop SMS alerts) from the resolution (62 €, SMS included). `klarstellung-monitor.txt` records that the 54 € are replaced and that the offer for new customers is not affected.

## Are units and scopes right?
**Values are right.** I found no wrong number. Tables are the strongest part: each cell became one claim with the correct row and column, including delivery times for Germany and Austria and the contract comparison.

**The same quantity is stored in different shapes:**
- Torque: `12`, unit `Nm` in the manual; `9 Nm`, unit null in the bulletin.
- Money: `54 € netto` with unit `€`; `42.000 €` with unit `EUR`; `49 € netto je Kühlstelle und Monat` with unit null.

**Net and gross** (the setup fee in two documents)
- `faq-abrechnung.md`: `180 € je Standort, einmalig`, basis "je Standort, unabhängig von der Zahl der Kühlstellen". Net is missing, although the model found the condition "all amounts are net".
- `servicezeiten.md`: `214,20 €`, basis "je Standort, einmalig, inklusive 19 % Umsatzsteuer". This one is right.
- 180 € plus 19 % is 214.20 €. The two agree. Without "netto" they look like a contradiction.

**Scope:** the torque of 9 Nm got the scope `alle Servicetechniker, Montagepartner`. These are the recipients of the bulletin. The real scope, "alle Baujahre" (all years of construction), is only in a sibling claim. In `beschluss-2026-02-10.md` the reason for rejecting an idea became its scope.

**Period:** "an höchstens zwei Tagen pro Woche" has basis and period `pro Woche`. The hotline has the period `montags bis freitags von 7 bis 18 Uhr`, the same text as its value. In `reisekostenrichtlinie.md` 13 claims have the period `Stand: 1. Juni 2025`; one claim in `lieferuebersicht.md` even has `Stand: 4. August 2025, Logistik, Radoslav Petkov`.

**Good:** `Höhe des Jahresurlaubs = 30`, unit `Arbeitstage`, basis `Fünf-Tage-Woche`, scope Kassel, period `Ab dem Urlaubsjahr 2026`. All fields are right. Its counterpart `28` in the same document is `gilt` without a period.

**Names differ between documents.** This is not counted as an error, because the model sees one document at a time. Examples: `Reiseklasse` / `Buchungsklasse`, `Reinigungshäufigkeit` / `Reinigungsintervall`, `Rabatthöhe` / `Rabattsatz`, `Energieverbrauch` / `Stromverbrauch im Dauerbetrieb`, `Standardpreis` / `Preis`. An exact match on subject and attribute misses these pairs.

## How long does a normal document take?
These documents are short: 1,183 to 3,089 characters, median 1,346. That is less than one page.

| Successful calls only | Median | Range |
|---|---|---|
| One document (conditions and all passages) | 34.5 s | 22.3–56.5 s |
| One passage | 6.3 s | 2.2–16.4 s |
| Conditions of one document | 1.9 s | 1.3–3.6 s |

- Successful rows add up to 997 s. Four failed attempts cost another 32 s. Together that is the known 1029 s.
- The rate is about 25 s per 1,000 characters. If it stays linear, a document of 10,000 characters takes about 4 minutes. This is an extrapolation, not a measurement.
- Three passages failed with HTTP 502 because the server rejects invalid JSON. Two passed on a plain retry. The third failed twice and passed after the client fix 962b180.

## Recommended prompt changes
In order of effect:

1. **Negation:** the value must be the affirmative form of what is denied and must not contain a negation word. A yes/no property gets an affirmative attribute. The attribute must not express a prohibition when `negated` is true. `negated` is true only if the sentence itself denies something; "outdated", "replaced" and "cancelled" are positive values.
2. **Conditions:** a condition must be a statement *about the document* or about all values of one kind. A single rule is never a condition, however important. Test: does it still hold for every other section? An issue date is not a period. If in doubt, return nothing.
3. **Period:** only calendar validity (from, until, during). Frequencies belong in `basis`. Clock times and deadlines belong in `value`. Circumstances belong in `scope`. Never repeat the value.
4. **Scope:** only who, where or which cases. Not the recipients of a message, not a reason, not the document type, not the subject again. Apply a document-wide scope or period to all claims it covers, in the same words.
5. **Exceptions:** a claim for a rule must carry its own restriction in `scope`, even if the exception is also a claim of its own. Keep quantity words such as "many" or "often".
6. **Modality:** judge by the state at the end of the passage. A number that was proposed and then rejected is `abgelehnt`. A value the text calls replaced needs an end date or must not be extracted as valid. Planned amounts are `vorgeschlagen`. Do not repeat the status in the value.
7. **Value and unit:** a number goes into `value` with its limiting word, the unit only into `unit`, reference quantity and tax only into `basis`. A threshold is a value, never part of the attribute.
8. **Subject:** name the product or rule in full, in the words of the document. Resolve "our", "the new value" and "the table".
9. **Trivial content:** skip attendees, minute-takers, issue date, place and end of a meeting, and opinions. Keep edition and effective date.

**Code can help independently of the prompt:** split number and unit, map `EUR` to `€`, flag `negated` together with a negation word in the value, drop a scope that repeats the subject, and drop a period that repeats the value. The modality schema has no state for "replaced"; that is a design question, not a prompt question.

## Per document
"Serious" counts claims with a defect from the upper part of the error table.

| Document | Passages | Claims | Serious | Wrong conditions | Seconds |
|---|---|---|---|---|---|
| homeoffice/faq-it.md | 7 | 20 | 3 | 0 of 1 | 36.5 |
| homeoffice/regelung-linz.md | 6 | 19 | 4 | 0 of 1 | 35.2 |
| homeoffice/richtlinie-homeoffice.md | 7 | 26 | 8 | 0 of 2 | 45.3 |
| homeoffice/rundmail-personal-2026-04.txt | 2 | 16 | 2 | 1 of 1 | 25.2 |
| preise/beschluss-2025-03-18.md | 5 | 24 | 3 | 1 of 1 | 37.9 |
| preise/beschluss-2026-02-10.md | 5 | 17 | 3 | 1 of 1 | 29.3 |
| preise/einstiegsangebot-neukunden.md | 5 | 14 | 7 | 3 of 4 | 26.8 |
| preise/faq-abrechnung.md | 2 | 21 | 4 | 0 of 1 | 29.3 |
| preise/klarstellung-monitor.txt | 2 | 13 | 1 | 1 of 2 | 24.9 |
| preise/protokoll-vertriebsrunde-2025-12.md | 6 | 20 | 10 | 0 of 0 | 36.3 |
| produkt/datenblatt-kz-12.md | 5 | 32 | 3 | 2 of 3 | 41.6 |
| produkt/faq-technik.txt | 3 | 18 | 4 | 0 of 0 | 30.9 |
| produkt/lieferantenblatt-dp-30.txt | 2 | 23 | 2 | 1 of 2 | 30.5 |
| produkt/serviceinfo-2026-03.md | 5 | 20 | 8 | 1 of 2 | 38.1 |
| produkt/wartungsanleitung-kz-12.md | 7 | 26 | 8 | 4 of 4 | 47.0 |
| reisekosten/hotel-fuldablick.txt | 2 | 19 | 2 | 0 of 2 | 29.5 |
| reisekosten/merkblatt-abrechnung.txt | 2 | 19 | 7 | 2 of 2 | 28.8 |
| reisekosten/quartalsbericht-vertrieb-2026-q1.md | 6 | 19 | 2 | 0 of 2 | 34.5 |
| reisekosten/reisekostenrichtlinie.md | 7 | 27 | 14 | 2 of 2 | 48.9 |
| reisekosten/rundmail-hotelpreise.txt | 2 | 11 | 1 | 3 of 3 | 22.3 |
| service/aushang-versand.txt | 2 | 20 | 6 | 1 of 2 | 28.9 |
| service/leitfaden-disposition.txt | 3 | 20 | 4 | 0 of 1 | 32.8 |
| service/lieferuebersicht.md | 6 | 22 | 5 | 2 of 2 | 48.1 |
| service/protokoll-service-logistik-2026-05.md | 5 | 23 | 4 | 2 of 2 | 34.6 |
| service/servicezeiten.md | 6 | 17 | 8 | 1 of 2 | 35.8 |
| urlaub/bundesurlaubsgesetz-auszug.md | 9 | 22 | 10 | 1 of 3 | 56.5 |
| urlaub/nachtrag-urlaubsordnung.md | 5 | 17 | 5 | 4 of 5 | 34.4 |
| urlaub/urlaubsordnung.md | 8 | 27 | 2 | 1 of 3 | 47.1 |

## Limits
- One reader, one pass. Some lines between classes are a matter of judgement, above all "trivial", "scope repeats the subject" and whether a condition covers the whole document.
- One model, one run, 28 development documents. The numbers do not apply to other models or to real customer documents.
- The documents are short and tidy. Long contracts, scans and nested tables are not covered.
- The effect on conflict detection is derived from the fields. The comparison itself was not run.
- Quotes were not judged separately. Code had already checked their positions.

Raw data: `experiments/claims/results/2026-12-15T23-02-40.197Z.jsonl`.
