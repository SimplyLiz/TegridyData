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

## C and D on partial knowledge

The knowledge run with Qwen (`qwen4-35b-a3b`) was stopped on purpose: 24 of 42 documents finished, 2 failed while comparing (`ATL-A`, `HEL-A`), 1 was in progress (`QUA-A`), 15 had not started (all registers, all precedence documents, three reports). C was then computed without a model: the stored B passages of all 30 cases plus `conflictContext` on that state. This is an interim result, not the complete measurement.

| Stress pack | B | C |
|---|---|---|
| Missing evidence passages | 16 | 6 |
| Missing counterevidence | 11 | 3 |
| Missing precedence evidence | 5 | 3 |
| Cases with added passages | - | 28/30, 8 of them gain labelled evidence |
| Controls with added passages | - | 11/12 |

- **C finds counterparts, but not always for the right reason.** 5 of the 8 recovered counterparts come from the correct conflict (Nimbus 3, Fjord 2). The 3 for Helio come from a wrong conflict: the P1 rule was set against the P2 rule.
- **Still missing:** Atlas (2), because the model judged the compared pair as unrelated, and Mosaik (1), because the pair was never a candidate although both documents are finished.
- **Most conflicts are wrong.** 2 of 8 are real. The others include two pairs with the same decision date and statements such as "delivery is not part of the metric" set against a deadline. They add foreign passages to almost every case, and D would state them as conflict notes.
- For the two real conflicts, the state changes correctly between open and resolved when the precedence document is selected and deselected.
- Both failures are output that broke our own relation checks. The log of that run does not say which check.

The documents left out can still change the numbers, above all for Helio and Quarz. They do not remove the wrong conflicts listed here, because compared pairs are not compared again.

## What this does not show
- Nothing about answers. C is an interim result, and the effect of the D notes on answers is not measured.
- The pack was built so that the counterpart is hard to find. Its six families follow one pattern. The numbers describe a limit of question-based search, not how often it occurs in practice.
- Question variants and states of one family are not independent observations.

## Reproduce
`node experiments/variants/audit.ts challenge` and `node experiments/variants/audit.ts stress`, with Ollama and `bge-m3`. Raw data with every passage: `experiments/variants/results/audit-*-B.json`. `--wissen` adds C and D and needs the local test machine.
