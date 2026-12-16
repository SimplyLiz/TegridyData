# Development journal

Started on 15 December 2026. Times are commit times (UTC+1).

## About this journal

**The project.** Axiom (repository name Everlast) is a notebook for company documents, similar in principle to NotebookLM. You upload PDF, DOCX, Markdown and text files, ask questions, and get answers whose citations open the original and highlight the quoted passage. The addition we set out to build is conflict handling: ordinary document search finds two contradictory decisions (one says 54 EUR, a later one says 62 EUR) and states one price. Axiom should show the conflict, say what is missing to resolve it, and change its answer when a document settles the question. The goal is stated in [section 1 of the plan](plans/2026-12-15-plan.md). The project is a prototype for one user.

**How to read it.** The entries are in time order, one per milestone. Each says what we set out to do, what happened, and what we learned or changed, and ends with the commits and reports. Where a document does not record why something changed, the entry says what changed and leaves the reason out. Failures and flawed measurements are kept in, because the later entries refer back to them. In the entries, "A" is the variant that puts all documents into the model's context (long context), and "B" is the variant that uses the app's hybrid search (RAG). "C" is B plus conflict logic and does not exist yet.

**How it is kept.** One entry per milestone, appended at the end. Older entries are not rewritten. Interim numbers live here, each with its date, sample size and the note that it is interim. The final numbers are collected in [user/benchmarks.md](user/benchmarks.md). All numbers below come from development cases, with one answer model that is a local one (Qwen4-35B-A3B on a local GPU machine). They do not apply to Claude, which is not connected yet.

## Where things are

| Topic | Path |
|---|---|
| Plan (goal, rules, architecture, measurement design, phases) | [plans/2026-12-15-plan.md](plans/2026-12-15-plan.md) |
| Current state and next steps | [HANDOFF.md](HANDOFF.md) |
| Decisions | [decisions/0001-embeddings.md](decisions/0001-embeddings.md), [decisions/0002-keyword-search.md](decisions/0002-keyword-search.md) |
| Architecture, per phase | [architecture/phase-1.md](architecture/phase-1.md), [phase-2.md](architecture/phase-2.md), [admin.md](architecture/admin.md), [phase-3.md](architecture/phase-3.md) |
| How the A versus B measurement works | [architecture/measurement.md](architecture/measurement.md) |
| Check reports | [a versus b](checks/2026-12-15-a-versus-b.md), [Qwen quotes](checks/2026-12-15-qwen-quotes.md), [follow-up questions](checks/2026-12-15-follow-up-questions.md), [real contracts](checks/2026-12-15-real-contracts.md), [Word numbering](checks/2026-12-15-word-numbering.md) |
| Documentation for readers | [user/](user/): [how-it-works](user/how-it-works.md), [architecture](user/architecture.md), [usage](user/usage.md), [setup](user/setup.md), [benchmarks](user/benchmarks.md), [research](user/research.md), [novara](user/novara.md) |
| Test cases (60, split into development and held-out), document pairs for the knowledge diff | [../evals/](../evals/README.md) |
| Novara acceptance suite (11 documents, 8 steps) | [../demo/novara/](../demo/novara/README.md), checked by [../evals/novara.test.ts](../evals/novara.test.ts) |
| Experiments and their raw results | [../experiments/](../experiments/): `positions`, `embeddings`, `keywords`, `quotes`, `followups`, `variants`, `claims`; each has a `results/` folder where a run was recorded |
| Code | [../src/](../src/): `extract` (reading files), `passages`, `embeddings`, `search`, `answer`, `citations`, `import`, `store`, `server`, `admin`, `model`, `claims`, `shared` (contracts). Interface: [../web/](../web/). Browser tests: [../e2e/](../e2e/) |

## Entries

### 1. Plan, scaffolding, first experiment prepared (15 Dec, 19:02 to 19:26)

**Set out to:** start phase 0 of the plan: repository, tests, CI, and two experiments (how the Claude API counts character positions in citations; which embedding model to use).

**What happened.** The plan and a handoff note went in as the first commit (`c8ea41c`). The handoff records that two external reviews were worked into the plan and that no further planning round was wanted, only fixing concrete errors. It also records what was checked against the Citations documentation: plain text returns character positions, PDF only pages, and citations cannot be combined with structured outputs (400 error). The unit the positions count in (UTF-16 or code points) was not documented, so experiment 1 was to test it with umlauts, emojis, combining characters and a table. Next came the TypeScript scaffolding, tests and CI with experiment 1 prepared (`fa794a4`) and a dry run against a simulated API (`6f7b97a`). Then the embeddings decision (`492ca31`): OpenAI on the server, bge-m3 locally for now, no embedding model on the server ([decision 0001](decisions/0001-embeddings.md)). The plan was edited to match.

**Where it stands.** Experiment 1 was never run against the real API. The handoff keeps it as waiting for the owner's approval of paid calls and a budget, and says not to use an API key until then. There is no decision document for it. The plan's condition for finishing phase 0 ("both experiments decided and documented") was therefore not met. The embeddings decision was made before experiment 2 measured anything. The reason for developing with bge-m3 was cost: OpenAI charges for embeddings, bge-m3 runs locally for free. The decision leaves the model size (small or large OpenAI model) open.

Commits: `c8ea41c`, `fa794a4`, `6f7b97a`, `492ca31`.

### 2. Test cases and the first embedding measurement (15 Dec, 19:42 to 19:52)

**Set out to:** write the 60 test cases with expected answers and evidence locations, and measure how well bge-m3 finds the evidence.

**What happened.** `ee0bdca` added 60 cases: 40 for development (28 documents) and 20 held out (18 documents), split by document family, with a format and a checker ([evals/README.md](../evals/README.md)). The held-out cases are kept in a separate folder and were not opened during development. `d08feb2` added the passage splitter, the Ollama embedder and experiment 2 for bge-m3.

**Result (interim, 15 Dec, bge-m3 only, development cases: 132 passages, 76 pieces of evidence in 36 cases).** Pure vector search finds 69 of 76 pieces among the first 5 with text only, 71 (93.4 %) with title and headings added, and 75 (98.7 %) among the first 10. The only evidence beyond rank 10 is one passage where the question names dates and the evidence refers to a paragraph. The lead of the title-and-headings variant at k = 5 is two pieces, which the report itself calls too small to count as proof. From k = 10 there is hardly any room left for differences, so the OpenAI comparison has to rely on k = 3 and 5. The measurement does not transfer to OpenAI embeddings or to larger notebooks. Raw data: [experiments/embeddings/results/](../experiments/embeddings/results/), report in [decision 0001](decisions/0001-embeddings.md).

Commits: `ee0bdca`, `d08feb2`.

### 3. Phase 1, the thin slice (15 Dec, 19:59 to 20:18)

**Set out to:** build upload, import, search, login and a clickable citation, end to end.

**What happened.** `5bc4d08` fixed the contracts and layout ([architecture/phase-1.md](architecture/phase-1.md)): SQLite through `node:sqlite`, positions as UTF-16 units everywhere, a new version selected in one transaction after step 4, and the shared types in `src/shared/api.ts`. `7b03768` added server, import, search, login and PDF extraction. `d0bcaed` moved PDF reading into its own thread, capped the number of passages and reported pages without text. `502fafc` added the interface with highlighted citations, an end-to-end test, and retry only where it makes sense.

**Decisions of this entry.** Until a language model is connected, the answer model is `fundstellen`: it prints the best passages verbatim with a quote and formulates nothing, and the interface says so. The plan had listed this phase as ending in a deployment ("step 2 of the demo runs on the server"). The handoff states that phase 1 runs locally, without Claude, OpenAI and deployment. The plan's phase 0 finish condition and this change of order are both recorded as facts; the reason for bringing phase 1 forward is not written down beyond "Phase 1 was brought forward, the experiments stay open" ([HANDOFF.md](HANDOFF.md)).

Commits: `5bc4d08`, `7b03768`, `d0bcaed`, `502fafc`.

### 4. Keyword search: the planned fusion was rejected (15 Dec, 20:21 to 20:29)

**Set out to:** add keyword search to the vector search, as planned in section 5.2: both in parallel, mixed by Reciprocal Rank Fusion (RRF).

**What happened.** Phase 2 got its contract (`f930831`), then multiple notebooks and the "new version" suggestion (`91127dd`). `30d949e` added keyword search with German word stems, and in the same commit the plan's section 5.2 was rewritten, because experiment 3 (keywords) contradicted the plan.

**What the measurement showed (15 Dec, development cases as above, bge-m3).** Vector search alone finds 75 of 76 pieces among the first 10. Equal-weight RRF of vector and the chosen keyword index finds 68 of 76; in the first 5 it finds 63 against 71. At k = 5 the blend has more evidence in one case and less in eight (sign test, p = 0.04). The report gives the cause: many questions use different words than the evidence, so the evidence is missing from the keyword list, and a passage at position 60 in both lists beats a piece of evidence that is only at position 1 in the vectors. Seven pieces drop out of the first 10, for example from vector rank 1 to blended rank 50, and from rank 8 to rank 80. No blend variant reached more evidence than vector search alone at any k from 1 to 20.

**What we changed.** The 10 best vector hits always stay, and up to 3 keyword hits missing from them follow. Recall therefore cannot fall below pure vector search. If the embeddings fail, the keywords alone determine the order. Trigram indexes were not chosen: they find nothing under three characters ("§ 12", "54"), and the development cases did not separate word stems from trigrams (p = 0.51). The report is explicit about what it does not show: whether the supplement gains anything is unknown, because only one piece of evidence is missing from the first 10. The decision has to be re-measured with the OpenAI model before the blend is finally rejected.

One more detail from the same report: a spot check with twelve self-written questions found "Yildiz" for "Yıldız" only after a fix that came out of the check, so that result is not independent evidence.

Commits: `f930831`, `91127dd`, `30d949e`. Report: [decision 0002](decisions/0002-keyword-search.md), raw data [experiments/keywords/results/](../experiments/keywords/results/).

### 5. Admin area, Markdown and DOCX, parallel branches (15 Dec, 20:24 to 20:37)

**Set out to:** add an admin area (encrypted API keys, token tracking), DOCX and Markdown import, and the interface for notebooks and version suggestions, on separate branches.

**What happened.** The admin contract (`35126fb`) and server (`b6bad1b`): separate password, keys stored encrypted and never returned, token counts recorded per call, costs computed when displayed ([architecture/admin.md](architecture/admin.md)). Markdown and DOCX import took over the numbers from the Word template (`851df8f`). The interface got notebooks, version suggestions and styled headings (`bcbed09`) and the admin pages (`b8c3c7f`); the browser test also runs against a real server (`9c6fa4c`). The handoff was updated after phase 2 (`95149a4`). Several merges followed. One merge is titled "Admin-Migration wird Nummer 4" (`87983e8`): the admin database migration had to take number 4 because phase 2 had taken the earlier ones.

Commits: `35126fb`, `b6bad1b`, `87983e8`, `851df8f`, `bcbed09`, `b8c3c7f`, `9c6fa4c`, `95149a4`, `c2ef3f6`, `ba2440a`.

### 6. Real documents show gaps (15 Dec, 20:45 to 21:31)

**Set out to:** try the app on real third-party documents instead of only the written test cases.

**What happened.** One DOCX fix (`c32f9af`: hidden text omitted, paragraphs before tables kept) and a fix for three further bugs (`b3063f7`: an accepted version stays selected, code blocks produce no false headings, upload into a deleted notebook). `f194703` added the OpenAI embedder and costs by provider; Ollama counts as free and models without a price show as "unknown". Then `eb217b4` recorded a check with four real contracts (226 passages): a 32-page, two-column collective agreement PDF, and three Word contracts.

**What it showed ([report](checks/2026-12-15-real-contracts.md), interim, four documents and five hand-picked questions).** All 92 list paragraphs from the three Word contracts show the same number as Word itself, checked through AppleScript. A gap appeared for questions that name a section number: "What does § 7 of the collective agreement say?" did not reach the answer model. The vector rank of the right passage was 118 and the keyword rank 7, which is outside the 3 added keyword hits. The report explains the keyword side: "steht" ("stands") is not a stop word and occurs in only 6 of 226 passages, so with bm25 it weighs about as much as "§ 7". The model got "Nummer 4.1.3" only at position 11 (vector rank 43, keyword rank 2). The report also lists a wrong "new version" suggestion (two different contracts from the same template) and visible Markdown characters in the DOCX view.

Interface changes in the same stretch: long answers keep the question in view (`85954a9`), answers render as Markdown with evidence markers kept in place (`a47ccfe`), and citations carry the file type so that asterisks in TXT and DOCX stay literal (`e075e0d`, merged in `4faed52`).

Commits: `c32f9af`, `b3063f7`, `f194703`, `eb217b4`, `85954a9`, `a47ccfe`, `e075e0d`, `4faed52`.

### 7. Questions about section numbers (15 Dec, 21:49 to 21:53)

**Set out to:** close the gap found in entry 6.

**What happened.** `3a13016`: if a question names "§ 7", "4.1.3" or "Punkt 13", passages where that section begins now come first among the keyword hits, ahead of references and tables of contents. For "§ 7" the keyword rank went from 7 to 1. The development cases and the spot checks did not change (`pnpm versuch:stichworte`). The passage reached the model at position 11 (before: missing), because the vector hits come first. `daa8a51`: the requested section goes to the model whole, ahead of the vector hits, up to the next section and at most 12 passages. Reason given in the report: with the new order alone the model often got only the beginning (132 of 6,544 characters of § 5; 61 of 5,797 of § 9).

**Result (interim, one 32-page document, "What does § n regulate" for all 22 paragraphs).** 19 arrive in full apart from whitespace. § 4 and § 15 are longer than the upper limit and are cut off, and for § 22 only the beginning was checked. The cost: 13 to 25 instead of 10 to 13 passages per number question. The cut-off is a known gap that is also written in the handoff: the model is not told that a long section was shortened.

Commits: `3a13016`, `daa8a51`. Report: [real contracts](checks/2026-12-15-real-contracts.md), addenda.

### 8. A local answer model, follow-up questions, interface (15 Dec, 22:34 to 22:58)

**Set out to:** get formulated answers without API costs, until Claude is connected, and make follow-up questions work in search.

**What happened.** `e4f0d84` connected a local model (Qwen4-35B-A3B on a local GPU machine, through an OpenAI-compatible interface) as the development answer model, with a quote measurement. The model puts quotes in tags into the text, and the code looks each one up in the passages and passes on the passage's wording.

**Quote result (interim, 15 Dec, 40 development cases, 10 passages from vector search, temperature 0, one run).** 139 of 139 quotes valid, one of them with the wrong passage number. 54 of 56 expected fact groups in the answer text. 72 of 76 expected pieces of evidence cited. Getting there took changes: in the first run 4 of 169 quotes were invalid, all of which occurred verbatim in a different passage than the one named, so the code now searches other passages too. In the second run the model closed a tag in a deviating form and the parser swallowed the rest, so it now accepts both forms. The report states the limit itself: parser and prompt were improved on the same cases they were measured on, so 139 of 139 is not independent evidence. It also lists content errors by the model, for example answering "No" despite a contradiction in the sources.

`2198ec5` made follow-up questions into standalone search questions, with a measurement.

**Follow-up result (interim, 20 self-written conversations, 36 pieces of evidence, vector search only).** First 10 results contain 31 of 36 with the raw follow-up and 36 of 36 rewritten (the fully worded original: 36). Rewriting costs about one second. The report records that the conversations and the prompt come from the same author, and that three runs gave different numbers despite temperature 0 (the table shows the last run; in the first, one request failed with a fetch error of unknown cause and the value at k = 10 was 35). `c45eef1` added select-all sources, copy with evidence and wording in the evidence list.

Commits: `e4f0d84`, `2198ec5`, `87f775f`, `c45eef1`, `a666afe`. Reports: [Qwen quotes](checks/2026-12-15-qwen-quotes.md), [follow-up questions](checks/2026-12-15-follow-up-questions.md).

### 9. First measurement A versus B, and its judge (15 Dec, 23:02 to 23:31)

**Set out to:** compare A (all documents in context) with B (the app's search) on the 40 development cases. The plan's design also has C, which does not exist yet.

**What happened.** `e0152a0` built the setup: the same model and prompt for both variants, a judge model, a hand-check sample and an evaluation ([architecture/measurement.md](architecture/measurement.md)). `be0e07a` corrected a documented certificate path. The first run was written up in `eb30e79` and `8dd077a`.

**Result (interim, 15 Dec, Qwen4-35B-A3B as answer model and as judge, 40 cases, one run, temperature 0).** Details in the [report](checks/2026-12-15-a-versus-b.md).

| Measure | A: all documents | B: the app's search |
|---|---|---|
| All fact groups in the text (code) | 32 of 36 | 36 of 36 |
| Evidence in the context (code) | 76 of 76 | 75 of 76 |
| Evidence cited (code) | 69 of 76 | 71 of 76 |
| Invalid citations (code) | 0 of 140 | 0 of 141 |
| Input tokens (code) | 462,422 | 84,375 |
| Duration, median (code) | 8.9 s | 4.9 s |
| Correct (judge) | 36 of 39, 1 not assessable | 39 of 40 |
| Conflicts detected (judge) | 5 of 7 | 6 of 7 |
| False conflicts (judge) | 0 of 28 | 2 of 28 |

The report's own reading: the setup works, B uses 18 % of the input tokens and answers almost twice as fast, and the run does not show that B answers better.

**What was wrong with it.** The judge was too lenient. Both false conflicts from B (a miscalculation, and net and gross treated as a contradiction) counted as "correct", and so did an A answer that missed two intervals. A B answer saying that no costs are stated was classed as "answered", leaving 3 of 4 correct abstentions. One verdict was unreadable because a quotation mark in the reason broke the JSON. Further limits listed in the report: the answer model and the judge are the same model, the hand sample (20 answers) was not filled in, the answer prompt was developed on the same cases, only one run instead of three, and the measurement ran on code `be0e07a`, before the merge with multiple chats and OpenAI embeddings, after which neither tests nor measurement were rerun.

**What we changed.** The judge was rebuilt in entry 11. The first run's numbers stay in the report and in this entry as the old judge's numbers.

Commits: `e0152a0`, `be0e07a`, `eb30e79`, `8dd077a`, `84e76bd`. Raw data: [experiments/variants/results/](../experiments/variants/results/).

### 10. Chats and the Word numbering fix (15 Dec, 23:12 to 23:31)

**Set out to:** support several chats per notebook; check the "§ 1" and "a)" numbers from Word, which the real-contract check had not covered.

**What happened.** `eb7de89` added several chats per notebook with their own history and address (merged in `5d86a11`; the migration turns the previous history into the first chat, after which older code can no longer open the database, as [architecture/phase-2.md](architecture/phase-2.md) notes). The admin branch was merged in `445b98e`. `093e9db` fixed how skipped list levels are counted, after a comparison against Word.

**What the check showed ([report](checks/2026-12-15-word-numbering.md), interim).** Nine third-party Word files showed 0 deviations after the fix. Seven self-built files had 348 numbers, 317 equal to Word and 31 shown as "-" on purpose, for cases where no reliable rule was established (jumps in restarted lists, going back to an earlier list, ordinals). The fixed bug: if "§ 1" is directly followed by "a)", Word counts the skipped level with its start value, so the next paragraph is "(2)" where the app wrote "(1)". A contract from a university confirmed the rule. Not checked: automatic "§ 1" in a third-party file (it did not occur in any), Word for Windows, files from LibreOffice or Google Docs, footnotes and tracked changes. Files imported before the fix keep their old numbers, and new texts carry the parser identifier `docx-2` (`5d45bf7` and `6c8489a` document this in the handoff).

Commits: `eb7de89`, `5d86a11`, `445b98e`, `093e9db`, `28f1623`, `6c8489a`, `5d45bf7`. Report: [Word numbering](checks/2026-12-15-word-numbering.md).

### 11. Preparing phase 3, and a stricter judge (15 Dec, 23:23 to 23:42)

**Set out to:** start the knowledge part (statements, relations, states, diff) while the answer model is local, and fix the judge before any further measurement.

**What happened.**

- Test data and the pure state function first: six document pairs for the knowledge diff (`ed2da26`) with expected and apparent changes, where layout-only, typo-only and heading-only pairs must produce exactly one or no entry. Then the state of statements from plan section 5.3 as a pure function without database or model (`54885bf`), whose scenario table became the test list. Where the plan is open, the tests are named "Auslegung: ..." (interpretation). The handoff records two open points found at this time: for the pair `besucher` only line breaks and whitespace change but `splitPassages` still moves the passage boundaries, so the per-passage hash from plan 5.4 would report changes that do not exist; and `decision` did not record which relations the user already knew.
- The first of those was solved in `fc3e1c5` by matching versions independently of passage boundaries, and the second in `e939684` ("please check" only for relations the user did not know yet). The contract for phase 3 ([architecture/phase-3.md](architecture/phase-3.md)) was written in `b1a7648`, adding a `basis` field to statements (net or gross, per month or per year) because of the first measurement's false conflicts.
- Judge (`1ead47d`): the judge now gives six partial verdicts per answer in separate requests, and the code derives "correct" from them. Invented conflicts, missing details and wrong calculations now rule out "correct". The sample shows neither variant nor verdicts. The old verdict files can no longer be evaluated and say so. Reason recorded in the report: the first judge counted errors as correct (entry 9). The answers have not been re-judged yet, so the numbers in entry 9 are still the old judge's.
- Extraction (`4dc82da`): statements with a verbatim evidence quote, plus an experiment over the development documents. The model supplies the quote and the code determines the position. A statement whose quote is not found exactly once in the passage is discarded and counted. Quotes may differ in line breaks and quotation marks (`75380c6`). The storage for runs, statements, relations and decisions came in `745245d`. `a635aa1` reduced this to one type for statements and updated the handoff.

**Not run.** The handoff states that the extraction has never been run with a real model, and the experiment `pnpm versuch:aussagen` has not been run against the local machine. The relation step (`relate.ts`) does not exist. The knowledge diff, knowledge view, queue connection and variant C do not exist either.

Commits: `ed2da26`, `dceeab2`, `54885bf`, `bcacf63`, `b1a7648`, `fc3e1c5`, `40ee639`, `1ead47d`, `1cca016`, `4dc82da`, `e939684`, `745245d`, `75380c6`, `6371329`, `32d350f`, `a635aa1`.

### 12. README and user documentation (15 Dec, 23:47 to 23:57)

**Set out to:** write the README and the user pages with measured values and the research question.

**What happened.** `84efe75` added the README and seven pages under `docs/user/`, and `fe29fd2` put them into English; merged in `1b22ca2`. The README status table says: conflicts, superseded statements and the knowledge diff are "in progress, not visible in the app yet"; answers with Claude are "planned, not connected yet"; embeddings via OpenAI are "both built, only bge-m3 measured". [user/research.md](user/research.md) states a research question (does structured knowledge narrow the gap between small and large models, by comparing A, B and C for each model) and says plainly that there are no results yet. [user/benchmarks.md](user/benchmarks.md) lists the figures from entries 2, 4, 8 and 9 including "What went wrong", and states that 624 unit and integration tests and 25 browser tests (Chromium only) pass.

Commits: `84efe75`, `fe29fd2`, `1b22ca2`.

### 13. Conflict contract, Novara acceptance suite, new baseline (16 Dec, 00:00 to 00:09)

**Set out to:** fix the HTTP contract for conflicts, diff and decisions; build an end-to-end demo that checks the whole workflow; freeze a new A versus B baseline.

**What happened.**

- `45cf5e0` added the knowledge routes and types (`src/shared/knowledge.ts`, 153 lines) and documented one rule: decisions do not carry over automatically when a statement is re-derived. The old decision appears next to the new statement for the user to confirm again, and automatic matching was postponed.
- `149841b` added the demo package for a fictional company, Novara Systems (11 documents, a decision 54 EUR against a decision 62 EUR, a clarification, three versions of a price policy, a contract amendment). `789cf9b` turned it into an acceptance suite with eight ordered steps and expected answers, with a checker that each expected quote occurs exactly once in the text the app extracts ([user/novara.md](user/novara.md)). Rules written down: expected results are committed before the first run; no prompt may contain examples from the suite; every run is recorded with date, commit and model, failures included. The suite is a controlled demo known during development, so it is kept separate from the benchmark.
- Before the first run, all eleven files were sent through extraction. Amounts, tables and section numbers arrived intact. Comparing versions 1.0 and 1.1 of the price policy showed a problem: the content is identical, but two of three passages count as changed, because the version and date in the page header are part of the extracted text. [user/novara.md](user/novara.md) says the comparison must ignore running headers and footers, and that the fix is in progress.
- `3237b05` added the baseline run: answers from the local Qwen model on commit `8dd077a`, A and B, three runs. The commit has 240 answers and says "noch nicht bewertet" (not yet graded). We state no correctness result for it. It will be frozen once it has been graded. [architecture/phase-3.md](architecture/phase-3.md) says that any change to search, splitting or the answer prompt makes it invalid.

Commits: `45cf5e0`, `149841b`, `3237b05`, `789cf9b`, `6c62d4e`. Raw data: [experiments/variants/results/](../experiments/variants/results/).

### 14. Documentation in English, final numbers postponed (16 Dec)

**What happened.** All repository documentation is being moved to English; the reports and decisions were renamed along the way (`08b4bff`). The A versus B figures and the test counts in the README and in [user/benchmarks.md](user/benchmarks.md) were replaced by "TBD before release" (`50143f7`), because they went out of date with each merge and each run. Interim numbers are kept in this journal and in the reports. The figures quoted from `user/benchmarks.md` in entry 12 are the ones it showed at that time.

Commits: `42485ea`, `08b4bff`, `50143f7`.

### 15. The baseline is graded and frozen, the judge is now too strict (16 Dec, morning)

**Set out to:** check the stricter judge against the four known misjudgments, grade the baseline with it, and freeze it.

**What happened.**

- Before the run, a bug in the judge was fixed (`f91f24e`): the server reports broken JSON from the model as HTTP 502, and the judge took that for a connection error. It would have repeated the same request unchanged, and grading could have stayed open for good.
- All four known misjudgments were gone, so the judge graded all 240 answers. Ten requests failed because LisaPC was briefly unreachable, and were repeated.
- Checked by code, B names 106 of 108 fact groups (A: 103) and needs 18 % of the input tokens.
- **What went wrong:** reading twelve rejected answers by hand showed that the judge now rejects correct answers too. One verdict lists an error and adds "no error" in the same sentence. Its "Correct" row is therefore not reported as a result.
- **Decision:** the answers are frozen, the judge is not. It is adjusted only after the blind sample has been filled in by hand, so that it follows human verdicts and not our impression.

Report: [baseline A versus B](checks/2026-12-16-baseline-a-versus-b.md). Tag: `baseline-ab-qwen`.

## Turning points

1. **Reciprocal Rank Fusion was dropped for a supplement** (entry 4, `30d949e`). Equal-weight fusion lost evidence (68 instead of 75 of 76 at k = 10, interim, bge-m3). Vector hits stay, and up to 3 keyword hits are added. [decision 0002](decisions/0002-keyword-search.md).
2. **Phase 1 before the experiments, and without deployment** (entry 3). The plan ordered phase 0 first; the handoff records that phase 1 was brought forward and runs locally. [HANDOFF.md](HANDOFF.md).
3. **Embeddings through OpenAI on the server, bge-m3 locally** (entry 1, `492ca31`). Decided before experiment 2, so the recall measured with bge-m3 does not transfer. [decision 0001](decisions/0001-embeddings.md).
4. **Answers from a local model, Claude later** (entry 8, `e4f0d84`). Formulated answers, follow-up questions, the A versus B measurement and phase 3 are all developed against a local model, so the numbers do not apply to Claude. [HANDOFF.md](HANDOFF.md).
5. **Number questions get the whole section** (entry 7, `3a13016`, `daa8a51`). Found by testing real contracts, not by the written cases. [real contracts](checks/2026-12-15-real-contracts.md).
6. **A stricter judge** (entry 11, `1ead47d`). The first A versus B run's judge counted invented conflicts as correct, so "correct" is now derived by code from partial verdicts. [a versus b](checks/2026-12-15-a-versus-b.md), [measurement](architecture/measurement.md).
7. **Passage-independent version matching** (entry 11, `fc3e1c5`). The per-passage hash in the plan reports phantom changes if only line breaks move the passage boundaries. [phase 3 architecture](architecture/phase-3.md).
8. **A `basis` field for statements, and decisions that do not carry over** (entries 11 and 13, `b1a7648`, `45cf5e0`). Both are additions to the plan, the first prompted by the false conflicts in the first measurement. [phase 3 architecture](architecture/phase-3.md).

## Open at this point

State at `6c62d4e`, as recorded in [HANDOFF.md](HANDOFF.md) (last updated in `a635aa1`, before entry 13), [user/novara.md](user/novara.md) and the README.

- **Claude is not connected.** There is no run with Claude as answer model, judge or extractor. The measurement needs a judge that is not the same model as the answer model.
- **Experiment 1 (character positions) has not run against the real API,** and the OpenAI embeddings are built but not measured. The choice between the small and the large OpenAI model is open, and so is the question whether the keyword supplement and the word-stem choice hold with OpenAI embeddings.
- **A versus B:** the new baseline (240 answers, three runs) is frozen and graded, but the judge is too strict (entry 15). The hand-check sample has not been filled in. The held-out cases have not been run. The individual comparison without keyword search is built but never run, and costs in money and import costs are not measured.
- **Phase 3 is partly built.** Done: extraction of statements, storage, state function, version matching, the contract for routes and types. Missing: `relate.ts` (the pair comparison, with scope and period still missing from the relation schema), connection to the queue, the knowledge diff, the knowledge view, variant C, the stop rule check for apparent contradictions. No test run of the extraction against a real model exists.
- **Novara suite:** defined, expected evidence verified, not run through the app. The page-header problem in version matching is not fixed as of the last commit.
- **Not done from the plan:** deployment, the demo on a server, measurement C, the one-time held-out run, phase 4 (polish, final README), a project name and the rights to the result.
- **Known gaps** (from the handoff): long sections cut off at 12 passages without telling the model (two sections of the collective agreement), different contracts from one template suggested as new versions, vectors of an accepted version keep the old title until re-embedded, an answer in progress is aborted by reloading, vertical text in PDFs, only Chromium tested.
