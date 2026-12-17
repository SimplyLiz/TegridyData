# Why does the second check report false conflicts?

> **Later:** continued in [causes and last test](2026-12-16-second-check-causes.md). The app has since changed: thinking in the second check, definition V2 ([night run](2026-12-17-night-run.md)).

As of 2026-12-16 · branch `evaluation` · measurement only, the app is unchanged · Qwen `qwen4-35b-a3b` on the local test machine, one pass per pair at temperature 0

**Result for Qwen: mainly the missing thinking, only partly our definition.** On the 9 pairs where the app's setting reports a false conflict, the narrower definition fixes 2 and thinking fixes 6. Of the 3 left, the narrower definition together with thinking fixes 2 more. No real conflict was lost in any setting that was tested on them. The two missed conflicts are found only with thinking and the register passage together.

**With Claude, also without thinking: the definition has a larger share than Qwen alone showed.** With today's prompt, Haiku 5.5 repeats all 9 false conflicts and Sonnet 5.5 repeats 6 of them. With the narrower definition, Sonnet goes from 6 to 3 of 10 and loses none of its 5 real conflicts. Haiku barely improves and loses real ones. So neither part is the whole cause: today's definition misleads every model tested, and the narrower one only clearly helps Sonnet, or Qwen with thinking. This is one pass on few known pairs, a hint and not proof. Details [at the end](#claude).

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

## Changes to the plan, made during the run

- The full matrix with three repetitions was dropped: with thinking it would have taken about 6 hours, based on the first call. The run on the local test machine was limited to 30 minutes. So there is **one pass**, and nothing here measures variation between repetitions.
- With thinking, V0 ran first on the 9 false pairs and three real ones, then on two more real ones and all 20 labelled pairs. Not run with thinking: `lauf3-42725097` and the two disputable pairs.
- V1 with thinking ran **only on the 3 pairs that were still wrong**. It was not tested on real conflicts, so it is not known whether this combination loses any.
- The stress pack audit the 8 pairs come from is a partial state: 24 of 42 documents were processed.

## False conflicts (second check)

After the two rules against false conflicts. "Lost" means that an expected conflict or replacement is no longer reported as any conflict.

| Setting | False, run 3 | False, stress | False, labelled | Lost real ones |
|---|---|---|---|---|
| V0, no thinking (the app) | 4/5 | 5/5 | 0/7 | 0/18 |
| V1, no thinking | 4/5 | 3/5 | 1/7 | 0/18 |
| V0, thinking | 3/4 | 0/5 | 0/7 | 0/18 |
| V1, thinking | 1 of the 3 left | not run | not run | not run |

Later the same day, V1 and V2 with thinking ran on all 37 pairs: [result](2026-12-16-second-check-causes.md#qwen-v2-with-thinking-fixed-in-advance).

- Before the rules, the only difference is one more false conflict in run 3: `lauf3-42725097` without thinking (V0 and V1), `lauf3-5fdb78b2` with thinking. The rules removed no real conflict.
- No replacement was lost and none had the wrong direction. No check failed, but one with V0 without thinking needed the second attempt, because the first output was rejected.

**Every pair that changes between settings**

| Pair | Expected | V0 | V1 | V0 thinking | V1 thinking |
|---|---|---|---|---|---|
| `lauf3-5fdb78b2` | unrelated | contradicts | contradicts | unrelated | - |
| `lauf3-5f13ab47` | unrelated | replaces | replaces | replaces | compatible |
| `lauf3-e2d8d44f` | unrelated | replaces | replaces | replaces | compatible |
| `stress-763` | unrelated | replaces | compatible | compatible | - |
| `stress-792` | unrelated | replaces | replaces | compatible | - |
| `stress-812` | unrelated | replaces | replaces | compatible | - |
| `stress-843` | unrelated | contradicts | contradicts | compatible | - |
| `stress-1633` | unrelated | replaces | compatible | compatible | - |
| `reise-ausgaben-quartal` | compatible | compatible | contradicts | compatible | - |
| `reise-bahnklasse` | unclear | contradicts | contradicts | unclear | - |
| `preise-standardpreis-offen` | contradicts | contradicts | contradicts | unclear | - |
| `reise-abrechnungsfrist` | contradicts | contradicts | contradicts | unclear | - |

`lauf3-97fdd570` (a condition against a period) is a false replacement in all four settings. "Compatible" for an unrelated pair counts as correct, because it is not shown as a conflict.

**What this says about the hypothesis.** It is only partly right. Without thinking, V1 fixes exactly the two pairs with a decision date, the kind of side statement it names, and turns one correct labelled pair into a false conflict. With thinking, the definition does matter: the three errors that remain are all false replacements, and V1 fixes two of them. Without thinking, Qwen answered "same attribute" for all 9 false pairs, so the rule against different attributes never took effect there.

**Side effect of thinking:** two clear contradictions became "unclear". They stay visible as open conflicts, but less decided than before.

## Missed conflicts (classification)

| | No thinking | No thinking, register | Thinking | Thinking, register |
|---|---|---|---|---|
| Atlas, 180 against 90 days | missed | missed | missed | **found** |
| Mosaik, 4,000 against 2,500 € | missed | missed | missed | **found** |
| 4 controls without a conflict | 0 false | 2 "unclear" | 0 false | 0 false |

Without the register passage the text does not say what the code stands for, so "unrelated" is understandable. Without thinking, the passage does not help and makes two controls worse. In this test the passage was put in by hand. Mosaik was also never a candidate in the app, so finding the passage and the candidate remains a separate problem.

## Cost

| Second check | Calls | Output tokens per call | Seconds per call |
|---|---|---|---|
| V0, no thinking | 37 | 230 | 5.8 |
| V0, thinking | 34 | 1,927 | 25 |

The longest output had 8,914 tokens. The app stops at 8,000 (`MAX_TOKENS`), so this check would have failed there. The experiment allowed 24,000. The times are rough: other programs were running on the Mac, and the load on the local test machine was not recorded.

## What this does not show

- General quality. The pairs are known, few, and partly chosen because they were wrong.
- Whether thinking improves the normal classification with all its candidates, or what it costs per document. Only four classification calls were tested.
- Claude with thinking, Claude on the missed conflicts, or Sonnet on the 20 labelled pairs. None of these was run.

## Smallest sensible change, not built

1. Turn on thinking for the second check only, and raise its token limit. It runs on few pairs, so the extra time stays limited.
2. Test V1 with thinking on the real conflicts before changing the prompt. The Sonnet result makes this test more worthwhile. For Qwen without thinking, V1 is not worth it.

Switching the second check to Haiku would not help: it makes the same errors and adds new ones.

Both belong to the time after the hand-in, see the [research backlog](../RESEARCH-BACKLOG.md).

## Reproduce

```sh
pnpm versuch:diagnose                                 # dry run
pnpm versuch:diagnose --echt --wiederholungen 1       # add --thinking, --variante V0, --nur PAIR
pnpm versuch:diagnose --teil einordnung --echt --wiederholungen 1
```

Raw data: `experiments/claims/results/diagnose-*.jsonl`. The stress pairs need the local database of the audit, which is not in the repository.

## Claude

Haiku 5.5 with V0 and V1 on all 37 pairs, Sonnet 5.5 with V0 and V1 on the 17 stored pairs, one pass each. V1 for Sonnet was added to the original plan so that both settings can be compared. Thinking was off, as in the app (`THINKING` in `src/model/claude.ts`), and the app sets no temperature for Claude. Effort was not sent either, so Haiku ran at its default `medium` and Sonnet at `high`. Checked against Anthropic's documentation: without tools, Sonnet's `between_tools` really means no thinking, but Anthropic advises against it for tasks like this one, see [causes](2026-12-16-second-check-causes.md). All 108 calls succeeded on the first attempt. One pair (`stress-792`, Haiku, V0) also ran once before as a test, with the same result, and is counted once.

**False and lost conflicts**, after the rules:

| Setting | False, run 3 | False, stress | False, labelled | Lost real ones |
|---|---|---|---|---|
| Haiku, V0 | 4/5 | 5/5 | 2/7 | 1/18 |
| Haiku, V1 | 3/5 | 5/5 | 2/7 | 2/18 |
| Sonnet, V0 | 3/5 | 3/5 | not run | 0/5 |
| Sonnet, V1 | 1/5 | 2/5 | not run | 0/5 |

On the same 10 unrelated stored pairs, Qwen without thinking reports 9 (V0) and 7 (V1). With thinking and V0 it reports 3 of 9.

**The 9 pairs that are false in the app's setting.** "False" means reported as "replaces" or "contradicts".

| Pair | Qwen V0 thinking | Haiku V0 | Haiku V1 | Sonnet V0 | Sonnet V1 |
|---|---|---|---|---|---|
| `lauf3-5fdb78b2` | right | false | right | right | right |
| `lauf3-5f13ab47` | false | false | false | false | false |
| `lauf3-e2d8d44f` | false | false | false | false | right |
| `lauf3-97fdd570` | false | false | false | false | right |
| `stress-763` | right | false | false | false | right |
| `stress-792` | right | false | false | right | **false** |
| `stress-812` | right | false | false | false | right |
| `stress-843` | right | false | false | false | false |
| `stress-1633` | right | false | false | right | right |

- **Three pairs are a false replacement with V0 for every model, also for Qwen with thinking:** `5f13ab47`, `e2d8d44f`, `97fdd570`. This speaks for the definition. V1 fixes two of them with Sonnet and two with Qwen and thinking, but not the same two.
- V1 fixes four pairs with Sonnet and breaks one, `stress-792`. With one pass, this can be chance.
- **Lost by Haiku:** `produkt-umgebungstemperatur` (a real contradiction, "compatible") in both settings, and with V1 also `reise-bahnklasse` (expected "unclear", "compatible"). In addition, Haiku turns the open contradiction `preise-standardpreis-offen` into "replaces" in both settings. This is not counted as lost, but it would settle a conflict that is open.
- **New false ones by Haiku on the labelled pairs:** `preise-einrichtung-brutto-netto` and `produkt-stromverbrauch` with V0, `preise-neukunde` and `service-hotline-juli` with V1. Qwen has none of them.
- No replacement was lost and none had the wrong direction.

**Reading, by the table fixed in advance.** "V0 only becomes good with Claude" did not happen: Sonnet is better than Qwen without thinking, but still wrong on 6 of 10. "V1 clearly lowers false replacements and loses no real one" holds for Sonnet, on only 5 real conflicts. Both play a part, so both are reported.

| Cost | Calls | Output tokens per call | Seconds per call | Cost per call | Total |
|---|---|---|---|---|---|
| Haiku | 75 | 226 | 2.2 | $0.0008 | $0.061 |
| Sonnet | 34 | 199 | 2.6 | $0.0155 | $0.527 |

Together $0.59 of the app's limit of $1, including the test call. The secret store's own count agrees. An earlier test call failed with HTTP 401 because the stored API key was no longer valid. It cost nothing and is not in the raw data.
