# Evaluation protocol

As of 2026-12-16 · fixed before variant D was measured and before the holdout was opened · harness: [`measurement.md`](../architecture/measurement.md)

Three questions, answered separately. A good result on one is no evidence for another.

| Level | Question | Evidence |
|---|---|---|
| System quality | Does TegridyData meet the product requirements? | Section 7, tests and the Novara run |
| Answer quality | Are answers correct, complete and verifiable? | Sections 3 and 4 |
| Architecture | Does the knowledge layer beat good conventional RAG? | B against D, section 2 |

This document sets the rules. Results go to `docs/checks/`, the summary to `docs/user/benchmarks.md`. Changes after the holdout is opened are listed in section 9 with their reason.

## 1. Variants

All variants use the same answer model, system prompt, documents, temperature and citation check. Only what is added to the request differs.

| | Passages | Conflict notes | Status |
|---|---|---|---|
| **A** Long context | All active documents in full | No | Runs |
| **B** Hybrid RAG | The app's search, `TOP_K` | No | Runs |
| **C** Counterparts only | B, plus the passages of known conflicts that the search missed | No | Retrieval audit only ([audit](../checks/2026-12-16-retrieval-audit.md)) |
| **D** Full app | As C | Yes: both sides, state, precedence, evidence | One run against B, exploratory non-blinded review by Claude, not graded ([night run](../checks/2026-12-17-night-run.md)) |

- **B against D is the primary comparison.** B is the app's own search, not a weakened one.
- C separates two possible causes: D is better because the model *sees* more evidence (C also improves), or because it is *told* the state (only D improves). C is diagnostic. It runs on the development cases and the counterevidence stress pack, never on the holdout.
- Where no open or resolved conflict touches the passages found, C and D send exactly the same request as B. Any difference there is noise and is reported as such.
- Claims as an additional search path are not built. They are a research question (section 10), not variant C.

## 2. Hypotheses

Decided on the primary metrics of section 3. "Refuted" and "not decidable" are valid results and are published.

| | Expectation | Supported if |
|---|---|---|
| H1 | B needs fewer input tokens than A | Fewer tokens in total on the same cases |
| H2 | C brings evidence into the context that B misses | More expected evidence in the context, none lost |
| H3 | D detects more real conflicts than B | More cases won than lost |
| H4 | D reports fewer false conflicts than B | More cases won than lost on cases without a conflict |
| H5 | D resolves resolvable conflicts correctly more often | More cases won than lost **and** no additional false supersession |
| H6 | D follows added, removed and changed evidence | All applicable dynamic tests of section 5 pass |
| H7 | D does not damage the other answers | Outside the conflict and validity categories, D loses at most one case more than it wins |
| H8 | The benefit justifies the effort | No threshold. Cost and benefit are shown side by side |

H1 has support from the development baseline: B used 18 % of A's input tokens ([report](../checks/2026-12-16-baseline-a-versus-b.md)). The others are open.

**H2 can hardly be decided on the development cases.** In the baseline, B found 225 of 228 pieces of evidence. The missing one, in all three runs, belongs to `urlaub-teilurlaub`, a case without a conflict. In all 12 cases with a real conflict or supersession, both sides were already in the context. There, C can only add passages that the case does not expect. Equal results of B and C on this set say nothing about larger collections.

**H8 has no break-even against B.** D sends everything B sends, plus conflict passages and notes, and also pays for extraction and comparison. It therefore never uses fewer input tokens than B. Only a break-even against A can exist: additional import tokens ÷ (A − D tokens per question).

## 3. Metrics

Reported as absolute numbers with denominator. There is no overall score.

**Primary**

| Metric | Definition | Decided by |
|---|---|---|
| Strict answer accuracy | Status right, nothing essential missing, no essential false claim, restrictions respected, conclusion permissible | Person, judge |
| Citation integrity | Valid citations / all citations. Invariant: every citation shown is valid | Code |
| Citation entailment | Cited statements supported by their quote / all cited statements | Person, judge |
| Citation completeness | Sufficiently supported statements / all statements that need evidence | Person, judge |
| Conflict precision, recall, F1 | Positive: the answer names a contradiction. Truth: the case is a real, unresolved contradiction | Person, judge |
| Resolution accuracy | Conflicts whose resolvability **and** result are right / all conflict and supersession cases | Person, judge |
| False supersession rate | Claims wrongly treated as superseded / claims that still hold. Separately in the stored state (D) and in the answer (all) | Code, person |
| Abstention | Correct: abstained / unanswerable. False: abstained / answerable | Person, judge |

- An answer with one essential false extra claim is not correct, even if every expected fact is there.
- A false resolution is worse than a missed conflict, because it conveys certainty without grounds. Every one is listed individually.
- `unclear` is neither a detected nor a false conflict and is counted separately.

**Diagnostic, by pipeline stage.** Each wrong answer is assigned to the earliest stage where the error can be shown.

| Stage | Measure |
|---|---|
| Parsing | Expected quote present in the extracted text, in reading order |
| Extraction | Claim recall, claim precision, negation, scope and period errors |
| Candidates | Expected pairs that reach the comparison |
| Relation | Relation type, direction and evidence right |
| State | Computed state right for the given relations |
| Retrieval | Expected evidence in the context |
| Generation | Wrong although the evidence and state in the context are right |
| Citation and viewer | Click highlights the cited passage |

## 4. Grading

1. **Code** decides whatever it can: quotes, positions, expected facts, states, tokens, durations.
2. **The judge** grades every answer by partial verdicts and does not know the variant. Currently this is the same Qwen model that answers, so it is **not independent**, and the baseline showed it to be too strict. Its figures are always labelled "model judge" and never carry a conclusion alone.
3. **A person** grades blind: the answers of B and D from **run 1 for all 20 holdout cases**, 40 answers in random order. Run 1 is fixed now so that nobody picks the best run. **This is the headline result of the project.**

Also read by a person: every false supersession, every invalid citation, and all holdout cases where judge and person disagree. Agreement between judge and person is reported. A second person for conflict and validity cases is desirable; agreement between the two is then reported as well.

Blinding has a limit: conflict notes can influence the wording of D. Labels from the interface are removed, the style stays. Outside raters, such as ChatGPT, never get the key of the blinded sample; their ratings stay unchanged and are not ground truth.

**State of the judge, 2026-12-16:** prompt `e03ed6af` is not frozen and is not used for C and D. Measured against reference verdicts for 120 calibration answers, it rejects 18 correct answers and accepts 4 of 12 wrong ones. The reference verdicts come from a Claude session, not from a person. A third version is being built and has not been measured yet: it checks against the documents, uses a fixed list of essential facts per case and has "unsure" as a verdict of its own. It is validated on 20 other development cases, without the holdout. "Unsure" counts as neither right nor wrong, is listed separately and goes to a person. That validation covers answers of A and B only. Before the freeze the judge is also checked on development answers of D that were given conflict notes, because their wording differs.

The judge prompt is frozen before the holdout is opened. Changing it afterwards means grading all variants again and reporting both versions.

## 5. Test material

Never added together, each set has its own table.

| Set | Size | Use | Says something about |
|---|---|---|---|
| Development | 40 cases | A, B, C, D, tuning allowed | Where errors arise |
| **Holdout** | 20 cases | A, B, D, once, at the end | The comparison, exploratory |
| Knowledge diff | 6 document pairs | D, checked by code | Change detection |
| Novara demo | 11 documents, 8 steps | D in the real app, `pnpm novara:live` | Whether the complete flow works |
| [Novara challenge](../../experiments/novara-challenge/README.md) | 43 questions, 14 claims, 8 relations, 12 state tests | B and D, one run; repeats only for unstable failures | Known hard error classes |
| [Counterevidence stress pack](../../experiments/novara-counterevidence/README.md) | 42 documents, 30 questions, 18 relations, 6 state sequences | Retrieval audit, then B, C, D if the audit shows a use | Limits of question-based search |

All Novara sets are known during development, so they are regression tests and no evidence of superiority. Expected answers never reach import, prompts or the answer model.

**Retrieval audit.** It runs before any answers of C are measured, without generating answers. Claims must come from the real model. Gold evidence is used only afterwards, for comparison.

| Metric | Definition |
|---|---|
| Intervention coverage | Cases in which C adds passages / all cases |
| Useful intervention coverage | Cases in which C adds at least one piece of evidence that B missed / all cases |
| Counterevidence recall, B and C | Counterevidence completely in the context / all defined counterevidence. Endpoints, bridges and precedence evidence separately |
| Recovery rate | Counterevidence missed by B and present in C / counterevidence missed by B. N/A if B misses none |
| Added passage precision, redundancy | Added passages with new relevant content, or without any new content / all added passages. Read by hand, because the gold evidence is not exhaustive |
| False interventions | Control cases with a misleading or unnecessary conflict intervention / control cases. Notes without a new passage are counted separately |
| Cost | Added characters and tokens, evidence lost compared with B |

Each piece of evidence still missing in C is assigned to the first stage that failed: claim not extracted, pair never compared, relation wrong, relation right but no intervention, lost to the limit on conflicts. Results are shown for all cases, and separately for those with an intervention. The second view is diagnostic only.

The [first audit](../checks/2026-12-16-retrieval-audit.md) covers B: it misses nothing readable in the challenge and 11 of 18 counterevidence targets in the stress pack. The challenge therefore stays at B and D.

**Dynamic tests.** D is checked for stored state and answer, A and B only for the answer with the same documents selected.

| Property | Expected | Material |
|---|---|---|
| Import order | Same result in substance | Challenge M01, demo order 08, 03, 04 |
| Reversible resolution | Open, resolved, open, resolved | Demo steps 1 to 4, M02 |
| Evidence removed | The relation loses its effect | M02, M05 |
| Partial supersession | Unaffected rules still hold | M05, Q29 to Q32, demo step 7 |
| Layout changed only | Empty knowledge diff | Demo step 5, diff pairs |
| Scope changed, wording identical | Diff reports the changed scope | M03, diff pairs |
| Irrelevant or duplicate document | Nothing changes, no added certainty | M04, M08 |
| Processing failed in part | The restriction is visible | M07, M09 |
| Server restart | Same stored state and answers | Missing, section 7 |

## 6. Procedure

**Conditions**
- Answer model, judge, quantisation, server build and embedding model are recorded. Extraction in D uses the **same model** as the answers; a stronger one would measure the model, not the architecture.
- Temperature 0, three runs per case and variant. At temperature 0 the repeats mostly show fluctuation of the server, not the spread of the model.
- The variants of a case run one after the other in rotating order, so that no variant always profits from the prompt cache.
- Timeouts and failed answers stay in the denominator. Infrastructure failures are repeated **and** counted.
- No external API without the operator's explicit approval. Local inference runs serially and never displaces a running job.

**Analysis**
- The unit is the **case**, not the answer. 20 cases with three runs are 20 cases. For the judge's figures a case counts as right if at least two of three runs are right; cases that flip are listed.
- B against D is paired: both right, only B, only D, both wrong. Every case in which only one is right is shown, **including those where D is worse**.
- The exact McNemar test is given as orientation only. With 20 cases it needs at least 6 to 0 differing cases for p < 0.05, and cases from the same document family are not independent. No claim of statistical superiority is made.

**Order**
1. Build C and D, run all variants on the development cases.
2. Fix general errors. No rules for individual test documents.
3. Validate the new judge on development cases that were not used to calibrate it, compare it with the manual sample, then freeze it. Only then grade C and D.
4. Freeze: tag the commit, record prompts, models and configuration.
5. Run the holdout once. Grade blind, only then open the key.
6. Publish everything. A fix after this point is not measured on the holdout again.

**Efficiency**, import and question separately:

| Import, per document and page | Question |
|---|---|
| Duration by step | Time to first character, total duration |
| Tokens for extraction and for comparison | Input and output tokens |
| Model calls, failed attempts | Search duration, failed attempts |
| Database size | Additional passages in D |

**Stored per answer:** case, variant, run, commit, model, prompt hash, selected versions, passages, conflict notes, answer, citations, tokens, durations, errors.

## 7. Product requirements

"Mock" means: browser test against the simulated server. That proves the interface, not the server. "Real" means: the same tests, or the acceptance script, against a real server with the local model; see [ACCEPTANCE.md](ACCEPTANCE.md) for the run of 2026-12-17/18.

The requirements are those of the original assignment, received on 2026-12-16. It expects no further functions.

| # | Requirement | Evidence today | Status |
|---|---|---|---|
| 1 | Create, rename, delete notebooks | `e2e/notebooks` (mock and real) | Met. The last notebook cannot be deleted, by design |
| 2 | Upload PDFs and process them | `e2e/belege`, `e2e/quellen` (mock and real), acceptance run with a PDF, Novara run with PDF, DOCX and MD | Met. The two-column PDF D23 is fixed (section 9) |
| 3 | Answers with citations | `e2e/belege` (mock and real), `e2e/antwort` (mock), acceptance run, Novara run | Met |
| 4 | Jump from the citation to the passage | `e2e/belege`, `e2e/quellen` (mock and real), acceptance run on a phone, Novara run | Met. Same quote twice in one document (M11) open |
| 5 | Follow-up questions in the same thread | `e2e/chat`, `e2e/chats` (mock and real); acceptance run: "Und ab wann gilt das?" answered from the earlier turn | Met |
| 6 | Everything still there after a reload | Reload in `e2e` (mock) and in the acceptance run; after stopping and restarting the real server, notebook, sources, chat and answers unchanged | Met |
| 7 | **Login, so that each user sees only their own notebooks** | A second account gets 404 on every route with an ID and changes nothing; the test fails if a new route is missing from it (`src/server/multi-user.test.ts`) | Met |
| 8 | Understandable errors | `e2e/wissen-fehler` (mock), `e2e/quellen` (mock and real); acceptance run: a broken PDF shows "Die PDF ist beschädigt oder keine PDF-Datei.", a question without a matching passage gets a refusal without citations | Met. The refusal's wording varies between runs |
| 9 | Usable on a phone | Acceptance run at 390 × 844: upload, question, citation, follow-up, errors, reload and restart without horizontal overflow | Met |

**On 7:** The product gets several users, each with their own notebooks (decision by the owner, 2026-12-16). Built and tested the same day. Separation between notebooks is not separation between users and is not presented as such.

## 8. Report

`docs/user/benchmarks.md` shows one table (A, B, D) with the primary metrics, tokens and median duration, the paired comparison of B and D, and three to five example answers with at least one in which D is worse, if there is one. Open values stay marked as open. If D does not beat B, the README says so.

Release checklist:
- [x] C and D in the harness, holdout selectable in `run.ts`, `bewerten.ts` and `auswerten.ts`
- [ ] Development run with A, B, C, D: run on 2026-12-17 (`experiments/variants/results/2026-12-17T02-04-27.294Z.jsonl`), not graded or reported
- [ ] New judge validated, checked against the manual sample and frozen
- [ ] Challenge pack: smoke set, then all cases
- [ ] Novara demo complete in the real app
- [x] Section 7: restart and mobile flow tested, browser tests against the real server ([ACCEPTANCE.md](ACCEPTANCE.md))
- [ ] Holdout run with A, B, D and blind grading
- [ ] Results, configuration and limits in the README

## 9. Deviations

Changes before the holdout was opened and before any answer of C or D was measured:
- 2026-12-16: retrieval audit and counterevidence stress pack added, C allowed on the stress pack. Reason: on the development cases and the challenge, B already finds nearly all evidence, so they cannot decide H2.
- 2026-12-16: requirements in section 7 taken from the original assignment. User separation is recorded as a deliberate scope limit (single-user prototype).
- 2026-12-16, later: that scope limit is withdrawn. Requirement 7 is built as the assignment states it, with several users.
- 2026-12-16: PDF column detection fixed, before any challenge answer was measured. In `23_Betriebshandbuch_Relay.pdf` the extraction had mixed the two columns line by line, so Q34 and M11 would have failed at the parsing stage. The rule is general: short paragraphs with headings count as columns when their lines are wrapped. Of the 26 PDFs in the repository only this one extracts differently.

## 10. After the release

- Claims as an additional search path
- Architecture against model size: Qwen and Claude, each with B and D. Needs approval for the API
- External benchmark subset of 30 to 50 cases (ALCE, RGB or RAGChecker)
- Scaling to large collections, where A no longer fits into the context
