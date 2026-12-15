# Check with real contracts

As of 2026-12-15 · Code: `b3063f7` · bge-m3, answer model `fundstellen`

**Result:** All 92 list paragraphs from three Word contracts match Word. For questions about a specific number, § 7 of the IT-KV did not reach the answer model. This is fixed, the model now gets the whole section, up to at most 12 passages.

## Documents
Not in the repo, because they are third-party texts.

| Document | Type | Passages |
|---|---|---|
| [IT-KV 2026](https://www.gpa.at/content/dam/gpa/downloads/kollektivvertrag/elektro,-it,-telekom/it/2026/Kollektivvertrag_IT_2026.pdf) (GPA) | PDF, 32 pages, two columns | 136 |
| [EVB-IT-Dienstvertrag](https://www.helmholtz.de/fileadmin/user_upload/05_Dienstvertrag_V2.0_word_01010.docx) (Helmholtz) | DOCX | 52 |
| [Arbeitsvertrag Handelsangestellte](https://wko.at/ktn/handel/handelangestellte-arbeitsvertrag-muster-1.docx) (WKO) | DOCX | 19 |
| [Arbeitsvertrag Handelsarbeiter](https://wko.at/ktn/handel/handelarbeiter-arbeitsvertrag-muster-1.docx) (WKO) | DOCX | 19 |

## Numbers from Word
Microsoft Word output the displayed number for each paragraph via AppleScript (`list string of list format`). It was compared with the text the app stored.

| Document | List paragraphs | Deviations |
|---|---|---|
| EVB-IT-Dienstvertrag, "1" to "4.1.6" via paragraph styles | 38 | 0 |
| Handelsangestellte, "1." to "13." and bullet lists | 27 | 0 |
| Handelsarbeiter, "1." to "13." and bullet lists | 27 | 0 |

- For bullet points and checkboxes from Word lists, the app's "-" counts as equal. The fact that it was a tick box is lost in the process.
- No paragraph is missing. The comparison first reported four as missing: Word outputs the symbol character at the start as "(" via script, the app correctly as "⇒".
- **Not checked:** automatically generated "§ 1" and "a)". They do not occur in these Word files.

## Evidence
One piece of evidence each in DOCX and PDF was clicked in Chromium. Both open the right place, the highlight also sits correctly in the two-column PDF.

## Questions about numbers
Rank of the sought passage among 226. The model gets 10 vector hits and up to 3 keyword hits.

| Question | Vector | Keyword | Position at the model |
|---|---|---|---|
| Was steht in § 7 des IT-KV? | 118 | 7 | missing |
| Was steht in Nummer 4.1.3 des EVB-IT-Vertrags? | 43 | 2 | 11 |
| Was regelt Nummer 13.2 im EVB-IT-Dienstvertrag? | 9 | 1 | 9 |
| Was steht in Punkt 13 des Arbeitsvertrags? | 1 | 1 | 1 |
| Wie hoch ist die Reisekostenvergütung im EVB-IT-Vertrag? (comparison without number) | 2 | 52 | 2 |

**Why § 7 is missing:** "steht" (stands) is not a stop word and occurs in only 6 of the 226 passages. With bm25 it therefore weighs about as much as "§ 7" (4 passages). Ranks 2 to 6 hold five passages with "steht" but without "§ 7". Rank 1 holds a passage that mentions § 7 of a different regulation.

**Proposal, since implemented (see addendum):** Among the keyword hits, move passages with the exact identifier from the question to the front. References and tables of contents contain the identifier too, so a heading with it should come first. Then re-measure with `pnpm versuch:stichworte`. Making "steht" a stop word only fixes this one phrasing.

### Addendum: section numbers come first
Since `src/search/section-numbers.ts`, for questions about "§ 7", "4.1.3" or "Punkt 13" (item 13), the keyword hits start with the passages where the section begins. Next come passages with the number in the heading path, then mentions and tables of contents. Measured on the same database:

| Question | Keyword before | after | Position at the model |
|---|---|---|---|
| Was steht in § 7 des IT-KV? | 7 | 1 | 11 (before: missing) |
| Was steht in Nummer 4.1.3 des EVB-IT-Vertrags? | 2 | 1 | 11 |
| Was regelt Nummer 13.2 im EVB-IT-Dienstvertrag? | 1 | 1 | 9 |
| Was steht in Punkt 13 des Arbeitsvertrags? | 1 | 1 | 1 |
| Was regelt § 5 / § 8 / § 9 / § 12 / § 15 im IT-KV? (new) | 1 / 3 / 2 / 1 / 12 | 1 each | 11 / 11 / 11 / 1 / 11 |

### Addendum: the whole section instead of just the beginning
With the new order alone, the model often got only the beginning: of § 5 132 of 6,544 characters, of § 9 61 of 5,797. Now the requested section is placed first in full, up to the next section, at most 12 passages. The 10 vector hits are kept behind it, so the positions in the tables above no longer apply.

Measured with "Was regelt § n im IT-KV?" for all 22 paragraphs:
- 19 arrive in full, apart from whitespace between passages.
- § 4 (7,276 of 8,681 characters) and § 15 (9,376 of 15,412) are longer than the upper limit.
- For § 22, the last one, only the beginning is checked. No paragraph follows to end it.
- § 10 exists twice, in the contract and in a reprinted regulation in the appendix. Both places go to the model and share the 12 slots.

The price: for number questions 13 to 25 instead of 10 to 13 passages go to the model, at most about 17,700 characters.

## Other observations
- **Wrong "new version" proposal:** The Arbeiter contract is proposed as a new version of the Angestellten contract. Both follow the same template, but are different contracts.
- **Visible Markdown characters:** The DOCX view shows "## 3.4 Leistungen …".
- **Display:** `fundstellen` shows only the first 3 hits. Keyword hits from position 11 on are therefore not visible in the app while the vector search is running.

## Limits
Four documents and five questions, selected by hand. This shows individual errors, but not a hit rate.
