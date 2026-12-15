# 0002: Keyword search with German word stems, as a supplement instead of a blend

As of 2026-12-15 · Decided after measurement, deviates from plan 5.2

**Decision:** The keyword search gets an FTS5 index with `unicode61`. TypeScript forms German word stems before indexing and before searching. Identifiers like "KZ-12" and sections like "§ 7" are searched as a fixed word sequence. No trigram index.

**How they work together:** The 10 best passages by vector always stay. Up to 3 keyword hits that are missing there come after them. Recall therefore cannot drop below pure vector search, but Claude gets up to 3 more passages. Whether the supplement gains anything is not shown: on the development cases only one piece of evidence is missing from the first 10. If the embeddings fail, the keywords alone determine the order.

**Rejected:** Equal-weight Reciprocal Rank Fusion, as provided in plan 5.2, made the results on the development cases worse: the first 10 passages that Claude gets contain 68 instead of 75 of 76 pieces of evidence.

## Experiment 3

Measured on 2026-12-15 with bge-m3 on the same development cases as in 0001: 132 passages, 76 pieces of evidence in 36 cases. All routes get title, heading path and text, stop words of the question are dropped everywhere. Sorting is by bm25, blended with k = 60 over the full rankings. Repeatable with `pnpm versuch:stichworte`, raw data in `experiments/keywords/results/`.

Pieces of evidence found among the first k:

| Search | 1 | 3 | 5 | 10 | 20 | MRR |
|---|---|---|---|---|---|---|
| at most possible | 36 | 72 | 76 | 76 | 76 | 1 |
| **vector only** | 35 | 66 | 71 | 75 | 76 | 0.926 |
| **on its own** | | | | | | |
| `unicode61`, `remove_diacritics` 0 | 21 | 39 | 42 | 52 | 58 | 0.650 |
| `unicode61`, `remove_diacritics` 1 and 2 | 20 | 39 | 42 | 52 | 58 | 0.636 |
| Word stems | 23 | 42 | 48 | 56 | 62 | 0.687 |
| **Word stems with identifiers (chosen)** | 23 | 42 | 48 | 58 | 64 | 0.687 |
| Trigram, whole words of the question | 20 | 43 | 45 | 51 | 63 | 0.619 |
| Trigram, words of the question split up | 25 | 45 | 54 | 62 | 66 | 0.714 |
| Trigram on word stems | 25 | 43 | 51 | 58 | 65 | 0.707 |
| **blended with vector** | | | | | | |
| `unicode61`, `remove_diacritics` 0 | 30 | 50 | 54 | 69 | 72 | 0.786 |
| `unicode61`, `remove_diacritics` 1 and 2 | 30 | 49 | 54 | 69 | 72 | 0.786 |
| Word stems | 31 | 52 | 61 | 67 | 72 | 0.813 |
| Word stems with identifiers | 30 | 54 | 63 | 68 | 72 | 0.799 |
| Trigram, whole words of the question | 31 | 50 | 57 | 68 | 73 | 0.806 |
| Trigram, words of the question split up | 30 | 57 | 63 | 70 | 74 | 0.832 |
| Trigram on word stems | 35 | 55 | 63 | 69 | 74 | 0.878 |

### The blend hurts on these cases
- None of the blends reaches more pieces of evidence at k = 1 to 20 than vector search alone. At k = 5, the blend with the chosen index has more evidence in one case and less in eight cases (sign test, p = 0.04). For the other indexes p is between 0.001 and 0.02. The values are not corrected for multiple testing, the direction is the same everywhere.
- The cause: Many questions use different words than the evidence. Then it is missing from the keyword list. At k = 60, a passage that is at position 60 in both lists beats a piece of evidence that is only at position 1 in the vectors.
- With the chosen index, seven pieces of evidence drop out of the first 10:

| Evidence | Vector rank | Blended rank |
|---|---|---|
| `reise-verpflegung-tagesreise/pauschale` | 1 | 50 |
| `urlaub-wartezeit/wartezeit` | 1 | 36 |
| `reise-abrechnungsfrist/ein-monat` | 1 | 12 |
| `preise-standardpreis-geklaert/preis-62` | 4 | 11 |
| `reise-abrechnungsfrist/sechs-wochen` | 5 | 16 |
| `homeoffice-erster-tag/formular` | 6 | 16 |
| `urlaub-teilurlaub/wartezeit` | 8 | 80 |

- `preise-einrichtung-brutto-netto/netto` and `/nettohinweis` rise from rank 6 to 3. No piece of evidence newly enters the first 10.
- The plausibility check with the chosen index does not change the picture, it only reduces the damage:

| Blend | 1 | 3 | 5 | 10 | 20 |
|---|---|---|---|---|---|
| k = 10 instead of 60 | 30 | 55 | 64 | 72 | 74 |
| only the first 20 of each search | 30 | 55 | 65 | 71 | 75 |
| vector counts double | 33 | 61 | 65 | 69 | 73 |
| first 20, vector counts double | 33 | 62 | 65 | 73 | 76 |

### Why word stems and not trigrams
The development cases do not decide this. Searched on its own, the split-up trigram is ahead by six pieces of evidence at k = 5, better in six cases and worse in three (p = 0.51). The lead of word stems over `unicode61` without stems is not proven either (seven to two cases, p = 0.18). What decides it is what the methods can do in principle:
- A trigram index finds nothing under three characters. "§ 12", "E4" alone, "54" or "IT" are therefore not searchable. That is exactly what the keyword search is for.
- Word stems do not find parts of compounds: "Hotel" does not find "Hotelpreise". Trigrams can do that. As long as the vector search is running, it covers these cases.
- `remove_diacritics` makes no measurable difference. 2 is chosen because it also covers characters with several accents.

The stemmer is Snowball for German, about 70 lines in `src/search/keywords.ts`. It matches the official test vocabulary (35,053 words), except for 18 forms with an apostrophe, which are split beforehand. The maintained alternative `@orama/stemmers` brings 3.5 MB for many languages, `snowball-stemmers` has been unchanged since 2022.

## Spot checks, not a measurement
Part numbers, sections, names and compounds hardly occur in the development cases. For these there are twelve self-written questions on four invented documents, placed among the development documents. Rank of the sought passage, "–" means not found:

| Check | Vector | Word stems with identifiers | Trigram split up | Vector + word stems |
|---|---|---|---|---|
| 3 part numbers, nearly identical | 1, 1, 1 | 1, 1, 1 | 1, 1, 1 | 1, 1, 1 |
| 3 sections | 1, 1, 1 | 1, 1, 1 | 3, –, – | 1, 1, 1 |
| 3 names | 1, 3, 2 | 1, 2, 1 | 1, –, 1 | 1, 1, 1 |
| 3 compounds | 1, 1, 1 | –, –, – | 1, 1, 1 | 19, 1, 1 |

- Here too, the vector search finds everything among the first three. The blend helps with two names and hurts with one compound.
- The keyword search found "Yildiz" for "Yıldız" only after a fix that came out of this check. The result is therefore not independent evidence.

## Addendum: real contracts
Checked the same day on four real contracts (226 passages, `docs/checks/2026-12-15-real-contracts.md`):
- The supplement helped in one case: "Nummer 4.1.3" is at rank 43 in the vectors, at rank 2 in the keywords, and so reaches the model at position 11.
- For "§ 7" it is not enough: vector rank 118, keyword rank 7, so not among the 3 additional hits.
- Unlike in the three section checks above, the vector search does not find these numbers among the first 10.

The decision stands. Follow-up: if the question names a section number, passages where that section begins come first among the keyword hits. § 7 thereby reaches keyword rank 1. The requested section also goes to the model as a whole, ahead of the vector hits. On the development cases and checks this changes no number (`pnpm versuch:stichworte`, row "Nummer vorn" (number first)).

## Grenzen
- At k = 10 the vector search already finds 75 of 76 pieces of evidence. These cases can hardly show that the keyword search helps, only that it hurts.
- The questions are mostly worded differently from the documents on purpose. Anyone searching literally is served better by the keyword search than measured here.
- 132 passages are few. In large notebooks with many similar part numbers the vector search may distinguish less well, this has not been measured.
- Measured with bge-m3. The experiment must be repeated with the OpenAI model on the server before the blend is finally rejected or switched on.
- If the vector search fails, the keyword search finds only 58 of 76 pieces of evidence among the first 10. The status `teilweise` (partial) has to say so.
