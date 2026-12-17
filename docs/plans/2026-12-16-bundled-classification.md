# Plan: classify several statements in one call

> **Later:** parked by Lisa on 2026-12-16 (`de904ff`), the branch `buendeln` was removed. Listed in the [research backlog](../RESEARCH-BACKLOG.md#3-speed-and-cost).

As of 2026-12-16 · Branch `buendeln`, from `main` at `1be4454` · Approved by Lisa: build it as an experiment and measure it with Qwen on LisaPC. **Not approved:** any paid call, and any change to how the app classifies.

**Status: parked by Lisa on 2026-12-16.** The three parts under "What gets built" are done. The measurement has not started and needs a new go-ahead, see [roadmap](../ROADMAP.md#later).

## Why

The knowledge layer compares every statement with up to 10 candidates, one model call per statement. In Novara run 3, about 18,000 characters of documents became 1,258,791 input tokens. About 75 % of that is this one step (219 calls of about 4,300 tokens).

Two things are sent again and again:
- The instructions, 21 % of the input of this step.
- The surroundings of the statement and of its candidates. Statements from the same passage have identical surroundings and largely the same candidates.

With Haiku, run 3 costs about $0.16, and 500 equally dense pages about $9. That is bearable. The waiting time (29.5 minutes of processing in run 3) is at least as good a reason as the money. The often quoted $180 for 500 pages applies only if Sonnet does everything, which is not planned.

## What the calculation showed

The inputs of run 3 were rebuilt from the stored database with the code of `main`, without a model call. Size in characters, classification only, without second checks and correction rounds. "Related" is what Qwen decided in run 3.

| Variant | Input | Calls | Most pairs in one call |
|---|---|---|---|
| Today, one statement per call | 3,225,940 (100 %) | 219 | 11 |
| Prefilter on short statements, everything related goes on | 78 % | 341 | 11 |
| Prefilter, only the later conflicts go on (best case, not reachable) | 49 % | 225 | 11 |
| Bundles of up to 2 statements | 60 % | 116 | 21 |
| **Bundles of up to 3 statements** | **1,506,302 (47 %)** | **83** | **31** |
| Bundles of up to 4 statements | 39 % | 66 | 41 |
| Whole passage | 24 % | 33 | 140 |
| Whole passage plus prefilter, everything related goes on | 26 % | 64 | not calculated |

Expected for bundles of 3: about 40 % less input for the whole knowledge layer, so about $0.11 instead of $0.16 for run 3 with Haiku, and about $6 instead of $9 for 500 pages. Output is assumed unchanged. These are calculations, not measurements.

**Correction of an earlier number.** The reports say that 2,305 of 2,666 compared pairs (86 %) were unrelated. 483 of those relations were only copied when document version 2 took over 19 unchanged statements, without a model call. 2,183 relations came from the model, 1,894 of them unrelated (87 %). The conclusion does not change. The table covers 2,180 of them: three came from re-checking earlier conflicts, not from classification.

**Reproduced on 2026-12-16** by `pnpm versuch:buendel`, every row of the bundle sizes to the character. Two additions:
- One of the 2,180 pairs was assigned to the wrong statement, because the second check had put its sides in a fixed order. Assigned correctly, the most pairs in one call are 10 today and 30 for bundles of 3. The sizes change by less than 0.03 %.
- The real bundled input needs a longer prompt and a candidate list per statement: 1,566,740 characters for bundles of 3, 48.6 % of today instead of 46.7 %.

The current candidate selection returns exactly the stored candidates for all 219 statements, so both variants see them in the original order.

## Decisions

| Question | Decision | Reason |
|---|---|---|
| Bundle statements of one passage? | Yes, up to 3 | They share their surroundings, and the code never compares them with each other. No context is lost. |
| Why 3 and not the whole passage? | Start small | Qwen already left out candidates in lists of ten. Up to 140 pairs in one call is a different task. Larger bundles only after 3 has passed. |
| Prefilter on short statements? | No | The instructions and short statements alone are 48 % of today's input. On top of whole-passage bundles it saves nothing, and it can drop a conflict that is only visible in context. |
| Similarity threshold? | No | Real pairs lie below the typical value of unrelated ones, see [Novara problems](../checks/2026-12-16-novara-problems.md#4-waiting-time). |
| Skip pairs within one document? | No | They are 42 % of the pairs and gave no conflict in run 3, but contradictions inside a document are part of the product. One run does not justify removing them. |
| Haiku for classification, Sonnet for the second check? | Open | Sonnet only sees what Haiku reports. It helps against false conflicts, not against missed ones, and roughly doubles the Haiku cost. Only if Haiku's second check proves worse. |
| Prompt cache | Nothing to build | The instructions are roughly 860 tokens, above the minimum of 512 for Haiku 5.5 and Sonnet 5.5. Whether it takes effect is unmeasured. |
| Batch API | No | Results arrive late, so it does not suit a live upload. |

## What gets built

1. **Dry run first.** A script in `experiments/claims` rebuilds the classification inputs from `~/.cache/everlast/data3/everlast.db` (read-only) and prints size, calls and pairs for bundle sizes 1, 2, 3, 4 and whole passage. It must reproduce the table above. A deviation is explained before any model call.
   - Skip run 9, it only copied relations.
   - For all kinds except `löst ab`, `a` is the statement that was classified. For `löst ab`, `a` is the replacing statement.
   - The scratch script behind the table is `~/.cache/everlast/kosten-sim/sim.ts`. It expects a copy of `src/` next to it with extra exports. Use it as a reference, do not commit it.
2. **Bundled classification** next to today's, not instead of it. Input: up to 3 statements of one passage, their surroundings once, each candidate and each passage once.
   - The reply has **one result list per statement**, each with `unrelated` and `results`.
   - The check that every candidate is judged exactly once stays, per statement. A correction round names statement and number.
   - Each statement is judged only against its own candidates, not against the union. Otherwise the two variants do not answer the same question.
   - Today's prompt, schema and `RELATE_VERSION` stay unchanged. A changed version makes a local server extract all documents again.
3. **Comparison script** with the same pairs for both variants, candidates fixed from the stored data. Every reply is stored at once, so an interrupted run can continue. Record kind per pair, correction rounds, failures, tokens, reading and writing time.

## Measurement

**Data**
- Run 3: all 2,180 pairs, as classified then.
- The 20 labelled relations from `evals/cases` (7 contradictions, 5 replacements, 1 unclear, 7 compatible), matched to statements by `labelledPairs` in `experiments/claims/check-pairs.ts`. Classify the passages that contain them with their normal candidates. A labelled pair that the candidate selection does not offer is reported separately, it says nothing about bundling.

**Runs.** Both variants three times, alternating, because results vary at temperature 0. One round on run 3 takes about 19 minutes today and, calculated, about 13 with bundles, so roughly 1.5 hours in total. The labelled pairs come on top, calculated a good 2 hours together.

**What counts as a miss.** A real conflict that the classification puts under "ohne Bezug", "gleich" or a proven "vereinbar", because then nothing checks it again. The kind before the second check is compared, so the second check does not blur the result.

**Rules, fixed before the first run**
1. No real conflict that today's variant finds in all three rounds may be missed by bundles in any round.
2. Pairs that today's variant itself misses in some rounds are listed one by one, not counted for or against.
3. Bundles may not have more failed calls than today. Correction rounds are reported, and their tokens count.
4. Pairs on which the variants disagree are compared with the disagreement of today's variant with itself. Clearly more disagreement is a reason to stop, even without a missed conflict.
5. If bundles of 3 fail, try 2. If 2 fails, the idea is dropped and documented.

**What this cannot show.** Only 13 pairs test for missed conflicts: 2 from run 3 (€54 against €62, and the replacement in document 08) and 11 labelled ones. Two more labelled conflicts, `homeoffice-tage-kassel` and `reise-bahnklasse`, never reach classification, because the candidate selection does not offer them. That is a gap of the selection, not of bundling. The third correct relation of run 3 came from the re-check after the clarification and does not pass through classification. Even with no miss, a true miss rate of up to about 21 % remains possible (95 %, treating the pairs as independent). Run 3 has no independent labels either, all its other judgements are Qwen's own.

## Before it goes into the app

1. More labelled conflicts, above all ones that are only visible in context. New development cases, never from `evals/holdout/`. Number and content are agreed with Lisa.
2. The same comparison with Haiku, **only after Lisa releases it**. Qwen does not tell whether Haiku forgets entries in longer lists. Calculated for run 3: about $0.11 per round today and about $0.06 with bundles. The cost limit reserves more than that.
3. Then the queue: progress is saved per statement today and would be saved per bundle. Re-checking earlier conflicts (`conflictsFor`) stays per statement.

## Limits

- One run at a time on LisaPC, agreed with the other sessions.
- Answer prompt, search and `src/passages/split.ts` stay frozen.
- Results go to `docs/checks/`, with a journal entry, also if the idea fails.
