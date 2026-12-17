# Novara acceptance suite

[← README](../../README.md)

Novara Systems is a fictional company with eleven documents: annual report, price policies, board resolutions, meeting minutes, a customer contract and a product catalogue. The suite checks whether TegridyData handles the complete workflow: upload, conflict, clarification, new versions and withdrawal of a source.

**Status, 17 December 2026:** The suite is defined, its expected evidence is verified, and it has been run through the app five times with the local model. The core workflow works; the remaining deviations are listed below.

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
2. **Evidence is checked by code.** Every expected quote must occur exactly once in the text that TegridyData extracts from the original PDF, DOCX or Markdown file. Line breaks are ignored.
3. **The run uses the real app:** real files, real import, a real language model, an empty data directory. The automated integration tests use a simulated model and do not count as an acceptance run.
4. **Each step is assessed separately:** the state of the conflict, the content of the diff, the required facts in the answer, and whether the citation leads to the expected passage. Answers are also read by a person, because matching strings do not prove that an answer is correct.
5. **Every run is recorded** with date, commit, model, duration, and expected and actual result for each step. Failed runs stay in the record.
6. **No tuning to the answers.** Prompts must not contain examples from the suite. Fixes have to address a general type of error.

The suite adds checks to the guide: each of its "additional checks" that can be asked as a question became one, and the order of uploads was made explicit.

## What the suite does not show

It is a controlled demo and was known during development. It shows whether the workflow works, not how well TegridyData performs on unknown documents. Its results are therefore kept separate from the [benchmark](benchmarks.md) with its 40 development and 20 held-out cases.

## What it has already revealed

Before the first run, we sent all eleven files through extraction. Amounts, tables and section numbers arrived intact in the texts we read. Comparing versions 1.0 and 1.1 of the price policy exposed a problem: the contents are identical, but two of three passages counted as changed because the version and date in the page header are part of the extracted text. The comparison of versions now ignores running headers and footers.

## Recorded runs

All runs used the real app with an empty data directory and the development model `qwen4-35b-a3b`, on 16 December 2026. The script's verdict was checked by hand against the answers and a selection of the screenshots.

| Run | Commit | Duration | Checks passed | Documents that needed a retry | Result |
|---|---|---|---|---|---|
| 1 | `99b6420` | no end recorded | 116 of 139 | not evaluated | failed |
| 2 | `d3a1263` | 36 min | 146 of 162 | 02, 05, 06 (twice), 07, 10 | failed |
| 3 | `3edbc3c` | 38 min | 148 of 162 | none | core workflow works, 14 deviations |

### Run 3 in detail

What worked:

- All eleven documents were imported, extracted and compared without a retry. The first seven took 21.6 minutes together, the clarification 08 took 2.4 minutes.
- The conflict between €54 and €62 was open after step 1. After the clarification €62 took precedence, with the replacing sentence as evidence. Deselecting 08 reopened the conflict, selecting it again resolved it.
- Alpenblick's monthly cost was €49 before the amendment and €57 after it.
- The rejected premium tariff, the missing Japan budget, the forecast for 2026 and the unscheduled CSV import were all answered with the necessary restraint.

The 14 deviations, judged by hand:

| Deviation | Count | Judgement |
|---|---|---|
| Further conflicts listed in the notebook | 8 | Four distinct pairs, repeated across the steps. Three are wrong or unhelpful, see below. The fourth is the genuine €54/€62 conflict a second time, between 03 and 08 |
| Unexpected resolved conflicts shown with an answer | 2 | The same pairs. The resolved €54/€62 conflict also appears with the cost after the amendment, where it is genuine but not needed |
| "Why does Alpenblick pay €49?" omits the end of the contract, 30 June 2028 (missing fact and missing citation) | 2 | Real gap, the rest of the answer is correct. It occurred in all three runs |
| Cost before the amendment: one quote failed verification | 1 | Real error. The app marks the sentence as "Zitat ungültig" instead of hiding it. The amount is correct |
| 2026 price from version 09: a different passage cited | 1 | Harmless, the cited passages support the answer |

The further conflicts that are wrong or unhelpful:

- **Identical statements about two decisions.** 03 and 04 each say that "the decision" covers only the standard price of the Enterprise tariff. Each sentence refers to its own decision, but the app lists them as a possible contradiction until 08 arrives.
- **"Exclusively BR-2026-042" against "BR-2026-042 and clarification BR-2026-047".** Documents 08 and 10 do phrase this differently, but 047 is the clarification itself. It stays open to the end.
- **Period against condition.** "Financial year 2027" is shown as replaced by "unless an individual special condition exists". These are different attributes.

### What changed between the runs

- **Swapped precedence.** In run 1 the app cited the right evidence but gave €54 precedence in some pairs. The answer itself still named €62, and the script did not check the direction at that time. The model now picks a label that contains the value and the document instead of a bare number. In runs 2 and 3 €62 took precedence.
- **Failed comparisons.** In run 2 the comparison of a document failed six times because the model left out a candidate, listed one twice or added a field. The follow-up request now names the affected numbers, and unambiguous variants are accepted.
- **Evidence from an unrelated document.** In run 2 two meaningless pairs turned into open conflicts as soon as version 02 was replaced. Their only evidence came from that document. Such evidence no longer counts without a second check.

Run 2 also contained an error the script did not notice: the answer on the 2026 price named PR-2027 v2.0 as authoritative for 2026, although the text says PR-2026. It did not recur in run 3. The answer prompt was not changed, so it can happen again.

The results vary from run to run even with the same code. One clean comparison run is not proof that form errors are gone for good.

### Night run, 17 December

Two more runs on commit `caf0b85`, one without and one with thinking in the second check (prompt V2). With thinking, the false conflict relations dropped from 5 to 0 and the €54/€62 conflict stayed intact. Deviations rose from 13 to 16, mostly because the suite allows only one pair for a replacement that several documents state. One real gap showed in both runs: document 11 replaces a sentence of document 06, but the app never compares the two, so the earlier €49 answer is not marked as outdated. A new question gets €57. [Report](../checks/2026-12-17-night-run.md)

The open problems and possible solutions are collected in [checks/2026-12-16-novara-problems.md](../checks/2026-12-16-novara-problems.md).

## Run it yourself

```sh
pnpm exec vitest run evals/novara.test.ts   # checks the suite, no model required
```

## Run it live

`pnpm novara:live` plays all eight steps through the real app in a browser: it uploads, selects, asks and reads like a user, and compares the result with the suite. At the end it deselects 08, decides the open conflict by hand, revokes the decision and selects 08 again.

1. Build the web client with `pnpm web:build`. Start the server with a language model ([Setup](setup.md)) and an `ANCS_DATA_DIR` that holds nothing but a new account (`pnpm konto anlegen <name>`). Without HTTPS it needs `ANCS_INSECURE_COOKIE=1`.
2. Start the run in a second terminal:

   ```sh
   read -rs E2E_PASSWORD && export E2E_PASSWORD   # password of the account, it is never written down
   E2E_USER=<name> E2E_BASE_URL=http://127.0.0.1:4173 pnpm novara:live
   ```

| Setting | Default | Effect |
|---|---|---|
| `NOVARA_OUT` | `/tmp/novara-live/<start time>` | Folder for `report.md`, `raw.jsonl` and the screenshots |
| `NOVARA_STEP_MINUTES` | `120` | Longest wait for import, extraction and comparison in one step |
| `NOVARA_ANSWER_MINUTES` | `10` | Longest wait for one answer |
| `NOVARA_NOTEBOOK` | `Novara` | Name of the notebook the run creates |

- The report is rewritten after every check, so a crash loses nothing. To continue, use the same server and folder: `NOVARA_OUT=<folder> pnpm novara:live --from <step>`. Steps have the names from `suite.json`, the last one is `manual-decision`.
- If import or extraction of a document fails, the run notes it and presses the retry button once.
- A deviation is recorded and the run goes on. Exit code `0` means everything matched, `1` deviations, `2` the run was aborted.
- Every conflict the suite does not expect counts as a deviation, including resolved ones. Whether it is really false is for a person to judge.
- All questions go into one chat, so later questions are asked with the earlier ones as history.
- The additional upload order 08, 03, 04 is not part of the run.

To try the run itself without a model, `PORT=4199 node e2e-live/fake-models.ts` imitates the language model (`LISAPC_URL=http://127.0.0.1:4199/v1`) and Ollama (`OLLAMA_URL=http://127.0.0.1:4199`). Most checks then deviate, as they should.
