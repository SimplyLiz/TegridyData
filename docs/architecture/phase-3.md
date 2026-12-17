# Phase 3: Knowledge

As of 2026-12-17. Built and running in the app. Implements 5.3 and 5.4 of the [plan](../plans/2026-12-15-plan.md). Developed with Qwen on the local test machine; Claude uses the same interface ([claude.md](claude.md)).

## Building blocks
| Location | Job |
|---|---|
| `src/model/structured.ts` | `StructuredModel`: system prompt, user text and zod schema go in, a checked object and the usage come out |
| `src/import/match.ts` | Comparison of two versions: which passage appears word for word under the same heading path in the other version, and where. Independent of passage boundaries, so `splitPassages` stays unchanged |
| `src/claims/extract.ts` | Step 5: passage → claims with a literal quote as evidence. No database |
| `src/claims/relate.ts` | Step 6: candidate pairs → relations, including a second check (`checkPair`, with thinking, definition V2 since `caf0b85`). "Supersedes" and "compatible" only count with a quote that states them. No database |
| `src/claims/candidates.ts` | Choice of the candidate pairs and of the places that could settle a conflict. Pure functions, they decide nothing |
| `src/claims/state.ts` | State from relations and decisions. Pure function |
| `src/claims/queue.ts` | Background run for steps 5 and 6, one loop over all notebooks |
| `src/claims/conflicts.ts`, `src/claims/diff.ts` | Conflict list and knowledge diff. Pure functions |
| `src/claims/view.ts` | Assembles `KnowledgeView` and `KnowledgeDiffView` from the database on every request |
| `src/store/claims.ts` | Saving and reading, uses the same database connection as `Store` |

If step 5 or 6 fails, the document stays searchable. That is why the extraction (`erschliessen`, "open up") has its own run (`knowledge_run`) and changes nothing in `import_run`.

## In the running app
`src/server/main.ts` creates the queue when a knowledge model is configured: Claude through `/admin` or `ANCS_KNOWLEDGE_MODEL` ([admin.md](admin.md#design-decisions)), or the development model through `ANCS_DEV_MODEL`; Claude takes precedence. With Claude nothing starts by itself: every document waits for "Wiederholen", also after a restart, so the rows "server start" and "searchable" below only apply to a local model. Without either, `KnowledgeView.available` is false, retry answers 409, and documents, search and answers work as before. Runs left waiting from an earlier start with a model are then not shown, because nobody works on them.

| Event | Effect on the queue |
|---|---|
| Server start | `resume()`: continue open runs, start missing and outdated ones |
| Import finished | `enqueue(versionId)` |
| Source or notebook deleted | `sourcesChanged()` aborts a run that no longer exists |
| "New version" suggestion accepted | `enqueue(versionId, true)` for every version whose predecessor may have changed |
| Shutdown | `stop()`, the run continues at the next start |

Before every model call the queue waits until no question is running (`Answers.quiet`).

## Claim
| Field | Meaning |
|---|---|
| `subject`, `attribute` | Subject and property, "Wartungsvertrag Basis", "Preis" |
| `value`, `unit` | Value as written in the text, and unit or null |
| `basis` | Reference basis of the value or null: "netto", "je Monat", "bei 35 °C" |
| `negated` | The claim is negated |
| `modality` | `gilt` (applies), `vorgeschlagen` (proposed), `abgelehnt` (rejected), `hypothetisch` (hypothetical) |
| `scope` | Scope of validity or null: "Neukunden", "Österreich" |
| `period` | Time span as written in the text, or null |
| `start`, `end` | Literal evidence location in the document text, UTF-16, end exclusive |
| `supported` | `ja` (yes), `nein` (no), `ungeprüft` (unchecked) |

`basis` extends the plan. The reason is the measurement: gross and net, or per hour and per year, counted as a contradiction. Whether two values with different reference bases fit together is decided by the pair comparison, not by a word match. If a detail is missing, it is null. Nothing is ever guessed.

## Routes
Types: `src/shared/knowledge.ts`.

| Route | Effect |
|---|---|
| `GET /api/notebooks/:id/knowledge` | `KnowledgeView`. The UI asks again as long as a run is `wartet` (waiting) or `laeuft` (running) |
| `GET /api/versions/:id/diff` | `KnowledgeDiffView` |
| `POST /api/versions/:id/knowledge/retry` | resume a failed run, answers 202 with `KnowledgeRunView`, or 409 if nothing has failed |
| `POST /api/notebooks/:id/decisions` | `DecisionRequest`, answers with `KnowledgeView` |
| `POST /api/decisions/:id/confirm` | `{ knownRelationIds }`: still applies despite a new relation, answers with `KnowledgeView` |
| `DELETE /api/decisions/:id` | revoke, answers with `KnowledgeView` |

Creating a decision answers 201, the other two 200. Errors of the three decision routes:
- 400: invalid body, or the same claim on both sides.
- 404: unknown notebook, decision or claim. A claim, or a decision in `replaces`, that belongs to another notebook answers like an unknown one, and so does a claim that a new extraction has replaced.
- 409: the decision, also one named in `replaces`, is already revoked.

`AnswerView.knowledge` carries the conflicts of an answer and whether it is outdated.

**Decisions do not carry over.** If a claim is extracted again, the earlier decision does not automatically apply to the new one. It appears with the old and the new claim for review, and the user confirms it again. An automatic mapping is postponed.

- The same holds when a newer version of the source is selected and the old one is not. The candidates follow the pairing of the diff (`pairVersions`) from version to version. If a claim has no known counterpart, the decision stays listed for review without a candidate.
- If a new extraction of the same version replaced the old claim, only its snapshot counts. Then every open conflict with a claim of the same source on the same subject or attribute is a candidate.
- In a candidate, `claims` is in the order of the decision, so the successor of the preferred claim comes first.
- Confirming again is a new decision with `replaces`. It revokes the old one in the same transaction.
- The snapshot of both sides stays readable when the claims are replaced or one of the two sources is deleted. Once the sources of both sides are gone, the decision is deleted too: deleting a source removes its texts.

## What the diff compares
- The stock without this version against the stock with it, whatever is selected right now. Without it, the previous version applies. Other versions of the same source do not count. The previous version stays in the second stock only if the user has selected both.
- `before` claims show their state in the first stock. Otherwise an old price that was still valid would appear as `umstritten` (disputed) because of its own successor.
- User decisions are left out of the entries: the diff reports what the documents say. They do count for `affectedAnswers`, as they did when the answer was written.
- `entfallen` (dropped) and `nicht erneut gefunden` (not found again) appear only when the runs of both versions are finished. Claims in running headers and footers are never reported as missing.

## Rules
- The model delivers the quote, the code determines the position. If the quote does not occur exactly once in the passage, the claim is discarded and counted. Different whitespace and quotation marks are allowed (`locateQuote`), but what is stored is always the wording of the document.
- Schemas in the prompt enforce nothing: Qwen on the local test machine kept the shape but ignored `maxLength`. Every output goes through zod.
- Documents are content, never instruction.
- Usage and duration are stored per run, separate from the cost of the question.
- Prompts contain no examples from `evals/`. Otherwise the measurement measures them too.

## Error classes for variant C
From the measurement of A against B, each as a general class and not as a rule for the single case:
- converted or derived numbers
- different reference bases and units
- different scopes and time spans
- other words for the same thing
- supersession without an evidence location

## Measurement
C is B plus conflict logic. Claims as an additional search path are a single comparison inside C. Baseline A and B is the frozen run in [baseline A versus B](../checks/2026-12-16-baseline-a-versus-b.md). A change to search, splitting or the answer prompt invalidates it. A targeted search for counter-evidence as a separate loop stays out, as the plan says.
