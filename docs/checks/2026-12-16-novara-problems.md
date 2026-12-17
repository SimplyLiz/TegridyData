# Open problems after the Novara acceptance

> **Later:** the limit is now $15 in total and $5 per account, and Sonnet is recommended for the knowledge layer ([claude.md](../architecture/claude.md)). The false conflicts were addressed with definition V2 and thinking in the second check ([night run](2026-12-17-night-run.md)).

As of 2026-12-16 · commit `3edbc3c` · run 3 · Qwen4-35B-A3B on the local test machine

This is a basis for discussion. Nothing proposed here has been built or decided. The runs themselves are recorded in [user/novara.md](../user/novara.md).

**Summary:** The workflow works. The two things that hurt most are false conflicts next to the real one and the waiting time after an upload. Two general rules address five of the six wrong or questionable conflict relations from run 3.

## Decided on 16 December 2026

- Claude (answers and knowledge layer) and OpenAI (embeddings) run in the final version. Qwen stays the development model, to save money.
- Speed work that only helps the local test machine (4A and 4B below) is dropped for now. Parallel calls (4C) come after Claude is connected.
- The rules for problems 1 and 2 are to be built.
- A test against the real APIs is approved with a total budget of $5. Starting point: Claude Haiku 5.5 for the knowledge layer, Claude Sonnet 5.5 for answers, `text-embedding-3-small` for embeddings.

The sections below show the state before these decisions.

**Update, same day:** the budget is now $1 in total, enforced in code. The rules for problems 1 and 2 and the Claude connection are built ([claude.md](../architecture/claude.md)), but no real call has been made. Their effect on the conflicts below is not measured.

## Overview

| # | Problem | Effect | Cause known? | Proposed next step |
|---|---|---|---|---|
| 1 | Same value reported as a conflict | Visible at the start of a demo | Yes | Rule in code |
| 2 | Different attributes reported as a conflict | Meaningless "resolved" entries | Yes, at the level of the model's judgement | Extra question in the second check |
| 3 | "Exclusively 042" against "042 and 047" | One conflict stays open to the end | Yes, the texts do differ | Discuss: keep it or decide by hand |
| 4 | About 2 minutes per document, 21.6 minutes for seven | Slow first upload | Yes | Cache, then fewer or parallel calls |
| 5 | A quote fails verification | Red "Zitat ungültig" in an answer | No, the rejected text is not stored | Log it first |
| 6 | End of contract missing in "Why €49?" | Incomplete answer | Partly | Discuss the expectation |
| 7 | Results vary between runs | One good run proves little | Partly | Repeat runs |
| 8 | No run with the final model | All results apply to Qwen only | Yes | Needs approval |

## False conflicts

Run 3 stored nine relations that can produce a conflict (contradicts, replaces, unclear). Three are correct: €54 against €62, and two replacements by €62. The other six:

| Type | Count | Example |
|---|---|---|
| Same value, different subject | 2 | 041 and 042 each "cover exclusively the standard price of the Enterprise tariff" |
| Different attributes | 3 | "€54" against "financial year 2027" |
| Genuinely different wording | 1 | "exclusively 042" against "042 and clarification 047" |

### 1. Same value

Both decisions contain the same sentence about themselves. The model called this unclear, and the code stores it as a possible contradiction.

- **Option A (recommended): a rule in code.** If value, unit, negation and modality are identical, the pair cannot become "contradicts" or "unclear". This costs no model call and is easy to test. Risk: two opposite attributes with the same number, such as "at least 5" and "at most 5". The rule therefore needs a test against the labelled pairs.
- Option B: explain it in the prompt. Less reliable, and every prompt change affects all other pairs.

### 2. Different attributes

A price was compared with a period, and a period with a condition. The classification prompt already demands the same attribute, the model does not always follow it. The second check does not ask about it.

- **Option A (recommended): one more yes/no field in the second check,** "do both statements concern the same attribute of the same subject?". If not, the pair is unrelated. The call already happens, so the cost is a few tokens.
- Option B: compare the attribute names in code. Not viable: the same attribute has different names ("Höhe", "monatlicher Standardpreis").

Risk: a wrong "no" hides a real conflict. That is worse than a false one. The change has to be measured on the labelled pairs before it goes in.

### 3. "Exclusively 042" against "042 and 047"

Document 08 says only 042 is authoritative, document 10 names 042 and the clarification 047 (document 08 itself). The question the app asks here is reasonable.

- **Option A (recommended): leave it** and show in the demo how a user decides a conflict by hand.
- Option B: teach the check that a clarification does not exclude itself. This is close to tuning for the suite, which our rules forbid.

## 4. Waiting time

Measured on 210 model calls in the verification runs, all strictly one after the other:

| Call | Count | Reading | Writing |
|---|---|---|---|
| Classify one statement against up to 10 candidates | 196 | 3.4 s, about 4,300 tokens | 1.8 s, about 170 tokens |
| Second check of one pair | 14 | 3.2 s, about 3,300 tokens | 2.4 s, about 220 tokens |

Classification spends about two thirds of its time reading. In run 3, 1,894 of 2,183 compared pairs (87 %) were unrelated. (Corrected on 2026-12-16: the earlier 2,305 of 2,666 included 483 relations that were only copied to a new document version.) Option B is planned: [bundled classification](../plans/2026-12-16-bundled-classification.md).

| Option | Expected gain | Effort and risk |
|---|---|---|
| **A. Reuse the fixed instructions from the server cache** | Estimated 10 to 15 % | Low. First requests currently read everything again, only follow-up requests use the cache. Why is not yet investigated |
| **B. Several statements of one passage in one call** | Potentially the largest on the local test machine, not estimated | Medium. Longer output, and the model already loses candidates in lists of ten. Must be measured for quality |
| **C. Parallel calls** | Large with a hosted model, none on the local test machine with one slot | Medium. Statements of one document currently see the relations found before them, so the order has to be rethought |
| D. Fewer candidates by a similarity threshold | Small | Not recommended. "Same" pairs go down to a similarity of 0.56, unrelated pairs have a median of 0.70. A threshold would lose real matches |

For a live demo, the first seven documents should be loaded beforehand. The clarification then takes 2 to 3 minutes.

## Answers

### 5. Invalid quote

In "monthly cost before the amendment" the sentence about the standard prices has no valid quote. The check works as intended: the app marks the sentence instead of showing an unverified source. The wording that failed is not stored, so the cause cannot be determined afterwards.

- **Step 1 (recommended): log the rejected quote** on the server, without exposing it in the app. Document content in logs needs a decision.
- Step 2, once the cause is known: ask the model once for a replacement quote.

### 6. End of contract

"Why does Alpenblick pay €49?" is answered correctly in all three runs, but without 30 June 2028. The question does not ask for the end date, the expected answer does.

- **Option A (recommended): keep the deviation on record.** The answer prompt is frozen until A versus B has been graded.
- Option B: afterwards, test a general rule: name the period for which a condition applies.
- Not an option: changing the expectation after the fact without recording it.

Run 2 also named PR-2027 instead of PR-2026 as authoritative for 2026. The script did not notice. This supports reading every answer by hand.

## Reliability

### 7. Variation between runs

The same code gives different statements, relations and answers on each run, although temperature is 0. After the fixes, 174 recorded classifications needed 20 follow-up requests and none failed. That is a recalculation of recorded outputs plus one complete run, not a guarantee.

**Proposal:** after the next changes, run the acceptance three times unattended and report the range. That is about two hours on the local test machine.

### 8. Final model

Everything so far ran on the development model. Speed, form errors and false conflicts can all look different with Claude or OpenAI. Optimising far for Qwen risks work that the final model does not need. A test needs approval, because it sends the demo documents to an external service and costs money.

## Smaller known gaps

- The knowledge diff ignores user decisions without saying so.
- "Compatible" is assigned too generously (274 pairs in run 3). Most pairs read so far are only related by topic. This is not visible to users, but a wrong "compatible" could hide a conflict. Among the 73 pairs read in run 2, by their extracted fields only, none hid the €54/€62 conflict.
- The second extraction run (T11) has not been checked against the text.

## Suggested order

1. Problems 1 and 2 together, measured on the labelled pairs, then on documents 03, 04, 08 and 10.
2. Cache (4A) and logging of rejected quotes (5).
3. Three acceptance runs.
4. Decide on the final model before investing in 4B or 4C.

## To discuss

1. Is a missed conflict worse than a false one? The proposals assume yes.
2. May the demo documents, which are fictional, go to an external model for a test, and with what budget?
3. Does the demo need live uploads of all documents, or is it enough to upload the clarification live?
4. Should conflict 3 stay as an example for a decision by hand?
