# Novara acceptance suite

[← README](../../README.md)

Novara Systems is a fictional company with eleven documents: annual report, price policies, board resolutions, meeting minutes, a customer contract and a product catalogue. The suite checks whether Axiom handles the complete workflow: upload, conflict, clarification, new versions and withdrawal of a source.

**Status, 16 December 2026:** The suite is defined and its expected evidence is verified. It has not yet been run through the app. Results will be added here, including failures.

## What is in the repository

| File | Contents |
|---|---|
| [`demo/novara/01_Initial`](../../demo/novara/01_Initial) | Seven documents that form the starting point |
| [`demo/novara/02_Live_Uploads`](../../demo/novara/02_Live_Uploads) | Four documents that are added one at a time |
| [`demo/novara/README.md`](../../demo/novara/README.md) | The guide with expected answers, translated into English (the German original is in git commit `789cf9b`) |
| [`demo/novara/suite.json`](../../demo/novara/suite.json) | The same workflow in machine-readable form: steps, questions, expected answers, evidence |
| [`evals/novara.test.ts`](../../evals/novara.test.ts) | Checks the suite itself against the documents |

Do not upload the guide or `suite.json` to the notebook. They contain the answers.

## The workflow

Steps build on each other, so their order is part of the test.

| Step | Action | Expected |
|---|---|---|
| 1 | Upload documents 01 to 07 | Resolutions BR-041 (€54) and BR-042 (€62) are shown as an open conflict. Twelve questions |
| 2 | Upload clarification 08 as a new source | Conflict resolved, €62 applies. The earlier price answer is marked as outdated |
| 3 | Deselect 08 | Conflict open again |
| 4 | Select 08 again | Conflict resolved again |
| 5 | Upload 09 as a new version of price policy 02 | Empty knowledge diff: only the page header changed |
| 6 | Upload 10 as a further version | Diff shows the 2027 price and the new minimum term |
| 7 | Select the older version 09 alongside 10 | €54 remains correct for 2026, no false conflict |
| 8 | Upload contract amendment 11 | Alpenblick's monthly cost rises from €49 to €57 |

In addition, documents 08, 03 and 04 are uploaded in that order into an empty notebook. The clarification must resolve the conflict even if it arrives first.

Some questions test for restraint: the rejected premium tariff, the budget for Japan that no document mentions, the forecast that must not be presented as an audited result, and the individual price that does not contradict the standard price.

## How we test

1. **Expected results come first.** Answers and evidence were committed before the first run through the app.
2. **Evidence is checked by code.** Every expected quote must occur exactly once in the text that Axiom extracts from the original PDF, DOCX or Markdown file. Line breaks are ignored.
3. **The run uses the real app:** real files, real import, a real language model, an empty data directory. The automated integration tests use a simulated model and do not count as an acceptance run.
4. **Each step is assessed separately:** the state of the conflict, the content of the diff, the required facts in the answer, and whether the citation leads to the expected passage. Answers are also read by a person, because matching strings do not prove that an answer is correct.
5. **Every run is recorded** with date, commit, model, duration, and expected and actual result for each step. Failed runs stay in the record.
6. **No tuning to the answers.** Prompts must not contain examples from the suite. Fixes have to address a general type of error.

The suite adds checks to the guide: each of its "additional checks" that can be asked as a question became one, and the order of uploads was made explicit.

## What the suite does not show

It is a controlled demo and was known during development. It shows whether the workflow works, not how well Axiom performs on unknown documents. Its results are therefore kept separate from the [benchmark](benchmarks.md) with its 40 development and 20 held-out cases.

## What it has already revealed

Before the first run, we sent all eleven files through extraction. Amounts, tables and section numbers arrived intact in the texts we read. Comparing versions 1.0 and 1.1 of the price policy exposed a problem: the contents are identical, but two of three passages counted as changed because the version and date in the page header are part of the extracted text. The comparison of versions has to ignore running headers and footers. The fix is in progress.

## Run it yourself

```sh
pnpm exec vitest run evals/novara.test.ts   # checks the suite, no model required
```

The acceptance run is currently done by hand, following the table above. [Setup](setup.md) explains how to start the app with a language model.
