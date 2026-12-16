# Retrieval audit: which evidence does B miss?

As of 2026-12-16 · B side only, no language model involved · app search unchanged, `TOP_K` 10 plus keyword hits, bge-m3 · code `70f6210`, challenge rerun after the column fix

**Result:** On the Novara challenge, B finds every piece of evidence, so C has nothing to recover there. On the counterevidence stress pack, B misses 11 of 18 counterevidence targets. Whether C recovers them is not measured yet, because that needs claims extracted by the real model.

| Evidence completely in B's context | Challenge | Stress pack |
|---|---|---|
| Documents, passages | 16, 38 | 42, 117 |
| All evidence | 67/67 | 38/54 |
| Counterevidence | not labelled | 7/18 |
| Both conflict endpoints | not labelled | 25/36 |
| Precedence evidence | not labelled | 1/6 |

The first run had 66/66 and one unreadable target: the evidence for Q34 was not in the extracted text, because the two columns of D23 were mixed line by line. That was a parsing failure, not a retrieval failure. It is fixed in `src/extract/pdf-layout.ts`. In the rerun only Q34 changed, the other 42 questions have the same scores.

Stress pack by case type:

| Type | Cases with missing evidence | Counterevidence missing |
|---|---|---|
| Open conflict, direct question | 4/6 | 4/6 |
| Open conflict, paraphrase | 3/6 | 3/6 |
| Resolved conflict | 5/6 | 4/6 |
| Other category, no conflict | 0/6 | no target |
| Unanswerable | 0/6 | no target |

The anchor is found in every conflict case. All missing endpoints are the counterpart.

## What this does not show
- Nothing about C or D, and nothing about answers.
- The pack was built so that the counterpart is hard to find. Its six families follow one pattern. The numbers describe a limit of question-based search, not how often it occurs in practice.
- Question variants and states of one family are not independent observations.

## Reproduce
`node experiments/variants/audit.ts challenge` and `node experiments/variants/audit.ts stress`, with Ollama and `bge-m3`. Raw data with every passage: `experiments/variants/results/audit-*-B.json`. `--wissen` adds C and D and needs LisaPC.
