# Judge calibration, interim report

As of 16 December 2026, 13:20. The operator stopped the runs here to review what exists. **No judge version is frozen.** The 240 frozen baseline answers are unchanged (tag `baseline-ab-qwen`, sha256 `964b1d67…`).

## In short

- The judge used for the [baseline report](2026-12-16-baseline-a-versus-b.md) (version 2) made mistakes in both directions. Against our reference it rejected 18 of 99 correct answers and accepted 4 of 12 wrong ones.
- The rebuilt judge (version 3) rejected all 12 wrong answers and 2 of the 99 correct ones. This is on the cases it was developed on, so it shows progress, not reliability.
- The same model gives different verdicts on the same input, even at temperature 0. In a repeat with an unchanged prompt, the citation verdict changed for 12 of 70 answers.
- An independent check is prepared (40 answers) but has not been evaluated.

## Judge versions

| Version | Prompt hash | What it does | Graded |
|---|---|---|---|
| 1, original | `3224b364` | one overall verdict | not run on this baseline |
| 2, stricter | `e03ed6af` | partial verdicts, does not see the documents | 240 of 240 |
| 3, calibrated | `74124888` | sees the documents, grades each sentence, code derives the result | 120 of 120 calibration answers |
| 3, with the conflict rule | `a0ec461a` | one more sentence in the claims prompt | 70 of 120, stopped |

All versions use Qwen4-35B-A3B on the local test machine, the same model that wrote the answers. Version 3 runs at temperature 0, without thinking, with at most 4,000 output tokens. The run for `74124888` took 31 minutes (about 15 seconds and 4 calls per answer) and had no failed requests.

## ChatGPT against judge version 2

ChatGPT graded the blinded sample of 20 answers without the key. Its grading is stored unchanged. It is an independent model rating, not human ground truth. Numbers 3 and 19 are listed separately because they were not blind.

| Criterion | Agreement (18 blind answers) |
|---|---|
| Status | 18/18 |
| Missing information | 17/18 |
| Wrong statements | 17/18 |
| Limits respected | 13/17 |
| Conclusion allowed | 17/17 |
| **Overall** | **15/17** |
| **Citation support, per section** | **37/48** |

| Overall: ChatGPT / judge | Answers |
|---|---|
| correct / correct | 14 |
| correct / wrong | 1 |
| wrong / correct | 1 |
| wrong / wrong | 1 |
| correct / no verdict | 1 |

| Citation support: ChatGPT / judge | Sections |
|---|---|
| yes / yes | 37 |
| partly / yes | 11 |
| partly / no verdict | 5 |
| yes / no verdict | 1 |

Sections without a verdict are left out of the 37/48. By variant, overall agreement is 7/7 for A and 8/10 for B, and citation support 12/16 and 25/32. Both numbers 3 and 19 disagree overall, in opposite directions; their citation support agrees in 5 of 6 sections. These samples are too small for a difference between A and B.

### Who was closer to the documents

| No. | Finding | Closer |
|---|---|---|
| 3, 9 | The judge demands details that the question does not need | ChatGPT |
| 4 | Both reject it, rightly. The judge also calls two correct statements wrong and misses that €180 net and €214.20 gross are the same price | neither |
| 10 | The judge accepts an apparent conflict as real | ChatGPT |
| 12 | Error of form only, no different reading | – |
| 19 | One sentence is literally wrong and corrects itself | borderline, left open |
| 6, 7, 20 | "Not applicable" against "yes" for limits | no consequence |

On citation support the judge was always the more lenient one. Many of these cases are sentences about what the sources do not say, or sentences without a citation that share a section with a cited one.

## Changes in version 3

- **Reads the documents.** Version 2 could not tell an addition that is true from one that is invented.
- **Essential and optional information are separated** before any answer is seen.
- **Each sentence** is supported, contradicted, not supported or unclear, and belongs to the core or to an addition.
- **"Contradicted" needs a verbatim passage** that the code finds in the documents. Otherwise the verdict is "unclear".
- **Code derives the overall result**, so a verdict cannot be both an error and "no error". Correctness and citation support stay separate.
- The rules are general. There are none for single questions, companies or amounts.

## Against our reference

The reference covers the 120 calibration answers: 99 correct, 12 wrong, 9 deliberately left open. It was drafted with AI assistance by the Claude session that also developed the judge and reviewed by the author. It is not blind, and no validation on held-out data has been done yet.

| Reference / judge | `e03ed6af` | `74124888` |
|---|---|---|
| wrong / wrong | 8 | 12 |
| **wrong / correct** | **4** | **0** |
| correct / correct | 78 | 95 |
| **correct / wrong** | **18** | **2** |
| correct / unclear | 3 | 2 |
| open / wrong | 4 | 5 |
| open / correct | 5 | 4 |

From version 2 to `74124888`, 32 of the 120 verdicts changed: 19 from wrong to correct, 3 from no verdict to correct, 8 from correct to wrong, 2 from correct to unclear. `fassungen.ts --einzeln` lists each one with its reason.

### The conflict rule

`74124888` read a real conflict between two documents (4 hours against 6 hours) as compatible. The added rule fixes one of the affected answers (`service-premium-sonntag` B/3). B/2 is still unclear.

On the 70 answers that both versions graded:

| Reference / judge | `74124888` | `a0ec461a` |
|---|---|---|
| wrong / wrong | 8 | 8 |
| correct / correct | 54 | 55 |
| correct / wrong | 1 | 0 |
| correct / unclear | 1 | 1 |
| open / wrong | 3 | 2 |
| open / correct | 3 | 4 |

The acceptance rule was written down before the run (`fa6f097`): keep the new version only if it rejects all 12 wrong answers and does no worse on the correct ones. Four wrong answers are still ungraded, so **the rule cannot be applied yet**. The code contains `a0ec461a`; until the rule is met, `74124888` is the version with a complete result.

## Noise

The rerun changed only the claims prompt. The other three calls had identical input. On 70 answers, the citation verdict still changed for 12. Status, missing information and limits did not change for any.

We have not looked for the cause. Consequence: a difference of a few answers between two variants or two judge versions is not a result, and citation support needs repeated grading before it is reported.

## Correct core, wrong addition

Graded by `74124888`, 60 answers per variant:

| | A | B |
|---|---|---|
| Core correct | 53 | 56 |
| Core correct, answer wrong because of an addition | 2 | 6 |
| Sentences | 223 | 237 |
| Contradicted sentences in the core | 4 | 2 |
| Contradicted sentences in an addition | 4 | 13 |
| Unsupported sentences | 2 | 1 |
| Median length in characters | 362 | 403 |
| Length against number of faulty sentences (Spearman) | 0.37 | 0.34 |
| Length against share of faulty sentences (Spearman) | 0.36 | 0.30 |

Of the 8 answers, our reference confirms 4 as wrong (A 1, B 3), all from one question where net and gross are reported as a conflict. It leaves 3 open and considers 1 a judge error. So B adds more faulty sentences here, but the effect rests on very few questions. Longer answers tend to contain more faulty sentences. The answer prompt has not been changed.

## Limits

- The calibration covers 20 development cases. Three runs of one question are not independent.
- Judge and answer model are the same model, so they can share mistakes.
- The reference comes from the developer of the judge.
- There is no comparison with version 1, and the 120 validation answers have only been graded by version 2.

## Recommendation

**Do not use any judge version for the final evaluation yet.** Version 3 is the better instrument on everything measured so far, but the evidence comes from its own development cases. Before it is used:

1. Grade the remaining 50 calibration answers, then apply the acceptance rule and freeze the version. About 13 minutes on the local test machine.
2. Only then open the filled-in validation sample (40 answers, 20 other cases) and compare.
3. Grade the 120 validation answers. About 31 minutes.
4. Decide whether version 1 is still worth a run: 120 calls for the 40 validation answers, 720 for all 240.
5. Grade citation support more than once, or report it with its noise.

## Reproduce

Raw data: `experiments/variants/results/2026-12-15T22-33-41.547Z*`. With `B` set to that prefix:

```
node experiments/variants/pruefung/referenz.ts $B.kalibrierung.referenz.json $B.urteile-qwen4-35b-a3b-74124888.jsonl --einzeln
node experiments/variants/pruefung/fassungen.ts $B.jsonl $B.urteile-qwen4-35b-a3b-e03ed6af.jsonl $B.urteile-qwen4-35b-a3b-74124888.jsonl --einzeln
node experiments/variants/richter/bewerten.ts $B.jsonl --nur kalibrierung   # resumes, needs the local test machine
```

The blinded validation sample is `$B.validierung.stichprobe.md` with `$B.validierung.dokumente.md`. Do not open a filled-in copy before the judge is frozen.
