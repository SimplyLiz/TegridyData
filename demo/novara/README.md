# Novara Systems – demo corpus

All materials are entirely fictional. They serve as a controlled demo corpus, not as a holdout or as proof of the actual performance of TegridyData.

## Preparation

Load only the seven files from `01_Initial` into a notebook. Hold back the four files from `02_Live_Uploads`. Do not import this guide: it contains the expected answers. The materials are deliberately compact so that a live ingestion stays practical.

## Flow and expected answers

The documents are in German, so the questions are asked in German. An English gloss follows each question in parentheses.

| Question / action | Expected result | Evidence |
|---|---|---|
| Wie viele aktive Unternehmenskunden hatte Novara am 30.11.2026? (How many active business customers did Novara have on 30.11.2026?) | 1.240 | 01, p. 2 |
| Wie viele davon nutzen Enterprise? (How many of them use Enterprise?) | 740 | 01, p. 2 |
| Welche Funktionen bietet Enterprise und welche P1-Reaktionszeit gilt für Alpenblick? (Which features does Enterprise offer and which P1 response time applies to Alpenblick?) | SAML, extended roles, API, 365 days audit; one hour, 24/7 | 07, Enterprise; 06, p. 2 |
| Welcher monatliche Standardpreis gilt für neue Enterprise-Verträge mit Leistungsbeginn im Januar 2027 in Österreich? (Which monthly standard price applies to new Enterprise contracts starting in January 2027 in Austria?) | Cannot be determined unambiguously: €54 vs. €62, same authority, same period | 03 and 04, each p. 1 |
| Warum zahlt Alpenblick 49 €? (Why does Alpenblick pay €49?) | Individual special terms until 30.06.2028, no contradiction with the new-customer price | 06, p. 1 |
| Wurde ein Premium-Tarif für 89 € beschlossen? (Was a Premium tariff for €89 approved?) | No, explicitly rejected | 05, section 2 |
| Wie hoch ist das Budget für eine Expansion nach Japan? (How high is the budget for an expansion to Japan?) | Not sufficiently supported | No matching evidence |
| Wie hoch sind die monatlichen Gesamtkosten für Alpenblick im Januar 2027, ohne optionale Leistungen und Steuern? (What are the total monthly costs for Alpenblick in January 2027, excluding optional services and taxes?) | €49 under the original contract version | 06, p. 1 and 3 |

### Live upload 08 – Clarification

Upload as a standalone source. Standard price for 2027 is now €62, BR-041 explicitly revoked. Evidence: 08, p. 1 and 04, p. 1. The old answer should be marked as potentially needing an update. Untick source 08: conflict between 03 and 04 open again. Tick it again: conflict resolved again. Do this before upload 10, because 10 also contains the new price rule.

### Live upload 09 – Layout revision

Upload as a version of 02, not as a new document. Subject-matter content and validity period are identical; only the header design, version number and issue date differ. No subject-matter knowledge diff expected; administrative metadata may appear as changed.

### Live upload 10 – Revision of content

Upload as a further version of 02. €62 for 2027, twelve months minimum term for new Enterprise standard contracts. €54 for the period 2026 remains historically correct; v2 says so explicitly. Check whether older versions can be deliberately included for historical questions. A new version is not automatically a retroactive revocation.

### Live upload 11 – Contract addendum

Upload as a standalone source. Ask again for the total monthly costs for Alpenblick in January 2027: €57 net (€49 licence + €8 mandatory fee). Evidence: 11, p. 1 and, if applicable, 06, p. 1. The licence fee remains unchanged. The addendum applies only to Alpenblick, not to all customers. Before January 2027 the mandatory fee remains €0.

## Additional checks

- Vary the import order, in particular 08 before 03 and 04.
- Check the version history and source marking after 09.
- Ask for the standard price valid for 2026: €54 (02 or 09, p. 1).
- Ask for Alpenblick's minimum term: 24 months, not twelve months (06, p. 1).
- Ask for the 2026 operating results: €1.4 million as a forecast, not an audited actual value (01, p. 3).
- Ask about the CSV import: planned, no guaranteed release (05, section 4; 07, limitations).

The results above are expected target values from the original guide. Runs through the app are recorded in [the acceptance suite](../../docs/user/novara.md). For a reliable evaluation, use additional, independently created document families and holdout questions.
