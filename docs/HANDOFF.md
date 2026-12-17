# Handoff: start of the build

> **Historical:** the handoff notes of 15 and 16 December, kept because the [journal](journal.md) cites it. Not maintained, and much of it is out of date: Claude has been called, phase 3 runs in the app, the product is called TegridyData and is deployed. Current state and open work: [ROADMAP.md](ROADMAP.md). The known gaps below moved to [phase-1.md](architecture/phase-1.md#known-gaps) and [phase-2.md](architecture/phase-2.md#known-gaps).

As of 2026-12-15, the first two points below added on 2026-12-16 · Current plan: [ROADMAP.md](ROADMAP.md)

## Status
- **Claude is connected, but has never been called** (2026-12-16). Read `docs/architecture/claude.md` first: how to switch it on, the releases per use case, the $1 limit, what is unchecked. No real call without the operator's go-ahead.
- Phase 3 runs in the app. The section "Phase 3" below describes an older state, see journal entries 14 to 22.
- The authoritative document is `docs/plans/2026-12-15-plan.md`. Two external reviews are worked in. No further planning round, only fixing concrete errors.
- Step 1 is done: scaffolding, tests and CI. The CI has never run, there is no remote. Node 24 via `fnm use`, check with `pnpm check`.
- Step 2 is prepared and verified in a dry run: `pnpm versuch:positionen --trocken`. The real run (`--echt`) is waiting for approval, until then do not use an API key.
- Step 3 is done: 40 development cases (28 documents) and 20 held-out cases (18 documents). Format and rules are in `evals/README.md`. **Do not open `evals/holdout/`.** Only the writing Opus agent has checked its contents.
- Embeddings are decided: `docs/decisions/0001-embeddings.md`.
- Step 4 is measured for bge-m3 (`pnpm versuch:embeddings`, result in the same document). The `Embedder` for OpenAI exists (`src/embeddings/openai.ts`), but it is not measured. The splitter `src/passages/split.ts` can be reused for phase 1.
- **Phase 1 runs locally**, without Claude, OpenAI and deployment. Structure and HTTP contract: `docs/architecture/phase-1.md`. The answer model is `fundstellen` (verbatim passages). Connecting later means one `AnswerModel` and one `Embedder`, both plugged in at `src/server/main.ts`.
- To start: `pnpm konto anlegen <name> --admin`, then `pnpm web:build` and `ANCS_INSECURE_COOKIE=1 pnpm server`. Ollama with bge-m3 must be running. Tests: `pnpm check`, plus `pnpm e2e` (against the mock, with `E2E_BASE_URL`, `E2E_USER` and `E2E_PASSWORD` against a server).
- Biome skips Markdown, `evals/documents` and `evals/holdout` so that character positions stay stable.
- Checked against the Citations documentation: plain text returns character positions (start from 0, end exclusive), PDF only pages. Citations and structured outputs together produce a 400 error. Within one request, citations must be on for all documents or off for all.
- Not documented and therefore to be tested: the unit the positions count in (UTF-16 or code points) and how sentences are split in tables.

## Phase 0, in this order
1. `git init`, commit the plan and handoff. TypeScript scaffolding, tests, CI without an API key. Check versions against the current documentation first.
2. **Experiment 1, character positions:** small script, real API, texts with umlauts, emojis, combining characters and a table. Check whether `text.slice(start, end) === cited_text`. Put the result in `docs/decisions/`.
3. Test documents of the fictional company and the 60 cases with expected answers and evidence locations, separated by document family. The 20 held-out cases are in a folder of their own and are not opened during development.
4. **Experiment 2, embeddings:** `text-embedding-3-small` against `text-embedding-3-large`, bge-m3 on the Mac as a comparison, measured by recall on the development cases. Until the OpenAI key is released, only bge-m3.

Done when both experiments are decided and documented. Phase 1 was brought forward, the experiments stay open.

## Phase 2
Done on branch `phase-2`, without external APIs: DOCX and Markdown, "new version" suggestion, keyword search, multiple notebooks. Structure and new routes: `docs/architecture/phase-2.md`.

- Keyword search supplements the vector search instead of being mixed in with equal weight. Why: `docs/decisions/0002-keyword-search.md`. Measure again with the OpenAI model (`pnpm versuch:stichworte`).
- Browser test against the real server: new `ANCS_DATA_DIR` with one account, then `E2E_BASE_URL`, `E2E_USER` and `E2E_PASSWORD`.

For development there are formulated answers from Qwen on the local test machine (`docs/architecture/phase-2.md`), not part of the product. Rewriting follow-up questions runs on it (`docs/checks/2026-12-15-follow-up-questions.md`). The measurement setup A versus B is in place and ran once with Qwen (`docs/architecture/measurement.md`, `docs/checks/2026-12-15-a-versus-b.md`).

Waiting for Claude: rewriting follow-up questions (interface is in place), formulated answers, measurement A versus B (setup is in place, numbers are missing). Without these three, phase 2 cannot be handed in.

### Measurement A versus B
One run with Qwen over the 40 development cases: B (the app's search) needs 18 % of the input tokens of A (all documents) and almost half the time. A quality advantage is therefore not proven. Numbers, individual cases and weaknesses of the judge: `docs/checks/2026-12-15-a-versus-b.md`.

Still missing for the hand-in:
- Claude as the answer model and a judge that is not the same model. `experiments/variants/lisapc.ts` so far wires up only the local test machine. The app's Claude adapters (`src/answer/claude.ts`) are not plugged into the measurement.
- Three runs per case, the manual sample, the one-time run with the held-out cases. `run.ts` so far loads only the development cases.
- The individual comparison without keyword search (`--varianten B,B-ohne-stichworte`), built but never run.
- Costs in money and the import costs. So far only tokens and duration per question are measured.

### Known gaps from phase 2
- Numbers from DOCX: "1." to "4.1.6" match Word in three real contracts (`docs/checks/2026-12-15-real-contracts.md`). "a)" matches in third-party files, automatic "§ 1" has only been checked on self-built files (`docs/checks/2026-12-15-word-numbering.md`). If a number cannot be determined reliably, "- " is shown instead of a guessed one. Files imported before `docx-2` keep their old numbers. The app rejects uploading the same file again, the source has to be deleted first.
- Not read: headers and footers, comments, formulas and text boxes without alternative text. Hidden text is missing on purpose; if it is hidden only through a style, it is read.
- Questions about a number ("What does § 7 say?") bring the whole section to the model, but at most 12 passages. Longer paragraphs are cut off without the model being told (IT-KV § 4 and § 15).
- Different contracts following the same pattern are suggested as a new version.
- After accepting a new version, its vectors stay computed under the old title until it is embedded again. The keyword index uses the new one immediately.
- Reloading or closing the tab aborts an answer in progress. Switching the notebook does not.

## Known gaps from phase 1
- Vertical text in a PDF: the proportional highlight computes horizontally. PDF text cannot be selected with the mouse.
- Multi-line table cells can get mixed line by line in the extraction.
- Checked only in Chromium, not in Safari or Firefox. The hidden password entry in the terminal is untested.
- Behind the reverse proxy set `ANCS_TRUST_PROXY=1`, otherwise everyone shares the login limit.

## Easy to overlook
- The state function is a pure module without a database and without a model call. The scenario table in 5.3 is its test list.
- Phase 2 must work completely without steps 5 and 6. A new version therefore becomes active after step 4.
- Carried-over statements need new source positions.
- Citations point to an immutable extracted text (`document_text`), even after a parser change.

- For the measurement: for apparent contradictions and supersessions, the counterpart also counts as evidence, although the answer does not always need it.
- `forbidden` also triggers when an answer only quotes the planted string as a warning. Check such hits by hand.
- h-07 and h-09 use the same documents, their results are not independent.

## Phase 3
Under construction, with Qwen on the local test machine. Structure and contracts: `docs/architecture/phase-3.md`.

Done, but not yet connected to the app:
- `src/model/structured.ts` and `src/claims/extract.ts`: statements with verbatim evidence. Never run with a real model.
- `src/store/claims.ts` (as `store.claims`): runs, statements, relations, decisions. Migration at the end of `schema.ts`.
- `src/claims/state.ts`: state function. "Please check" reports only relations the user did not know yet.
- `src/import/match.ts`: finds unchanged passages of a new version, independent of passage boundaries.

Next:
1. Finish the baseline: the run `2026-12-15T22-33-41.547Z.jsonl` measures A and B on 8dd077a, three runs. Grade it with the new judge, first look at the four known misjudgments from `docs/checks/2026-12-15-a-versus-b.md`. Then put the result in `docs/checks/`, set a tag, send a new sample for review.
2. Run `pnpm versuch:aussagen` against the local test machine and evaluate it. Not at the same time as a measurement, the machine has only one slot.
3. Build `src/claims/relate.ts`. For `löst ab` (supersedes) and `vereinbar` (compatible), the store requires an evidence location. Scope and period of the relation are still missing from the schema.
4. Connect it to the queue, then knowledge diff, knowledge view and variant C.

To solve along with the diff: newly derived statements get new IDs, and the user's decisions have to move along with them.

Test data: 6 document pairs for the knowledge diff in `evals/diff/`, rules in `evals/README.md`.

## Needs approval
- **Before the real run of experiment 1:** approval, budget and which key. It comes from a secret store, never through chat or a file.
- **Before experiment 2:** approval for an OpenAI key. The secret store holds two, which one stays active is unresolved.
- **Before deployment:** server and domain.
- **Before the hand-in:** rights to the result. The name is settled: TegridyData.

## Deliberately not building
Graph database, hypergraph, agents, counter-evidence search as a loop of its own, history view, MCP, model router.
