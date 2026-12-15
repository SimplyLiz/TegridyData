# Phase 3: Knowledge

As of 2026-12-15, under construction. Implements 5.3 and 5.4 of the plan. Development uses Qwen on LisaPC. Claude follows later through the same interface.

## Building blocks
| Location | Job |
|---|---|
| `src/model/structured.ts` | `StructuredModel`: system prompt, user text and zod schema go in, a checked object and the usage come out |
| `src/import/match.ts` | Comparison of two versions: which passage appears word for word under the same heading path in the other version, and where. Independent of passage boundaries, so `splitPassages` stays unchanged |
| `src/claims/extract.ts` | Step 5: passage → claims with a literal quote as evidence. No database |
| `src/claims/relate.ts` | Step 6: candidate pairs → relations, including a cross-check. No database |
| `src/claims/candidates.ts` | Choice of the candidate pairs and of the places that could settle a conflict. Pure functions, they decide nothing |
| `src/claims/state.ts` | State from relations and decisions. Pure function |
| `src/store/claims.ts` | Saving and reading, uses the same database connection as `Store` |

If step 5 or 6 fails, the document stays searchable. That is why the extraction (`erschliessen`, "open up") has its own run (`knowledge_run`) and changes nothing in `import_run`.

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
| `POST /api/versions/:id/knowledge/retry` | resume a failed run |
| `POST /api/notebooks/:id/decisions` | `DecisionRequest`, answers with `KnowledgeView` |
| `POST /api/decisions/:id/confirm` | `{ knownRelationIds }`: still applies despite a new relation, answers with `KnowledgeView` |
| `DELETE /api/decisions/:id` | revoke, answers with `KnowledgeView` |

`AnswerView.knowledge` carries the conflicts of an answer and whether it is outdated.

**Decisions do not carry over.** If a claim is extracted again, the earlier decision does not automatically apply to the new one. It appears with the old and the new claim for review, and the user confirms it again. An automatic mapping is postponed.

## Rules
- The model delivers the quote, the code determines the position. If the quote does not occur exactly once in the passage, the claim is discarded and counted. Different whitespace and quotation marks are allowed (`locateQuote`), but what is stored is always the wording of the document.
- Schemas in the prompt enforce nothing: LisaPC kept the shape but ignored `maxLength`. Every output goes through zod.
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
C is B plus conflict logic. Claims as an additional search path are a single comparison inside C. Baseline A and B is the frozen run in `docs/checks/`. A change to search, splitting or the answer prompt invalidates it. A targeted search for counter-evidence as a separate loop stays out, as the plan says.
