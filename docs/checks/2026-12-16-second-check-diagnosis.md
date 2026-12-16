# Why does the second check report false conflicts?

Started 2026-12-16 · branch `evaluation` · measurement only, the app is unchanged

## Fixed before the first run

**Question.** 17 stored conflict relations were judged by hand: 5 right, 1 disputable, 11 wrong. 8 of the 11 are "replaces" between side statements. Is the cause the model, the missing thinking, or our definition of "replaces", which accepts "or their rule"?

**Reading.**

| Observation | Reading |
|---|---|
| V1 clearly lowers false replacements and loses no real one | the definition is the cause |
| V0 only becomes good with thinking or with Claude | the model or its inference is the cause |
| Both help | report both |

A lost real conflict weighs more than a false one. The set is small and known. It shows causes, not general quality.

**Variants.** V0 is today's prompt. V1 changes one line, the definition of "replaces": both statements must answer the same question, the replaced answer must no longer hold, and a sentence that replaces a whole rule is not enough for side statements such as a date, the start of a period or the subject. Both switches live in `experiments/claims/diagnose.ts` as a wrapper around the model. `src/` is not touched, and a test pins `RELATE_VERSION`.

**Pairs.** 37: the 29 known pairs (9 from Novara run 3, 20 labelled) and 8 from the stress pack.

**Labels of the 8 stress pairs, checked against the original texts.** No label was changed.

| seq | Expected | Check |
|---|---|---|
| 781 | replaces, a wins | LA-2702-07 gives the LG-63 value in LA-2701-23 priority and repeals the one in LA-2701-11 |
| 1453 | replaces, a wins | BA-2702-03 does the same for BC-17 |
| 763, 1633 | unrelated | Decision dates of two different decisions, with the same value. Both stay true after the repeal |
| 792 | unrelated | Value against start of the period |
| 812 | unrelated | Value against what the metric includes |
| 843 | unrelated | Value against the name of the metric. The register confirms the name |
| 1041 | disputable, not counted | OPS-42 stands for class P1 only according to the register, and the register is not in the input of this pair |

**Objections noted in advance.**

- V1 names "date, start of a period, subject". These are the kinds of side statements in the stress pairs 763, 792 and 1633. No text was copied, but V1 was written knowing the errors, so a gain on the stress pairs is weaker evidence than one on run 3 or the labelled pairs.
- V1 leaves the instruction for `sameAttribute` unchanged. It still says "true" when one statement says that the other's rule is replaced. The rule against different attributes can therefore stay ineffective in V1 too.
- A pair that V1 no longer calls "replaces" can become "contradicts" instead, because that verdict also covers doubt. This would still be a false conflict and is counted as one.

**Missed conflicts (classification, Qwen only).** Four calls, each with ten candidates: the stored comparisons of that time, with a target pair put in place of the last ones where it was missing. Two contain a missed conflict (Atlas DG-09, Mosaik FI-28), all four contain a control: the rule for another category of the same family. Each call runs with and without the register passage that explains the code. Found means that the pair would reach the second check. Without the register, "unclear" for a control is defensible, because the text does not say what the code stands for.
