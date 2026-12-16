# Roadmap

As of 16 December 2026, afternoon. All runs are stopped. What follows is discussed with Lisa before anything starts again.

This page says what exists and what is planned. How we got here is in the [journal](journal.md), details for the next session are in [HANDOFF.md](HANDOFF.md) (product) and [evaluation/HANDOFF.md](evaluation/HANDOFF.md) (evaluation). rubik reads the sections "Next" and "Later" and every open checkbox on this page, at most five bullets per section.

## Goal

A notebook for company documents whose answers can be checked against the original, and which shows contradictions between documents instead of guessing. The evaluation must be trustworthy even if our own approach comes out worse.

## Stages

| Stage | Status | Evidence |
|---|---|---|
| Import, versions, citations with highlighting | done, runs locally | [phase 1](architecture/phase-1.md) |
| Notebooks, chats, follow-up questions, hybrid search | done | [phase 2](architecture/phase-2.md) |
| Answers with a local model (Qwen) | done, for development | [quotes](checks/2026-12-15-qwen-quotes.md) |
| Statements, conflicts, decisions, knowledge diff in the app | built. Two rules against false conflicts added, their effect not measured | [Novara problems](checks/2026-12-16-novara-problems.md) |
| Measurement A versus B | answers frozen, no reliable judge yet | [baseline](checks/2026-12-16-baseline-a-versus-b.md), [judge](checks/2026-12-16-judge-calibration.md) |
| Measurement of C and D (with the knowledge layer) | harness built, nothing measured | [protocol](evaluation/PROTOCOL.md) |
| Claude for answers and knowledge | built against a simulated API, never called | [Claude connection](architecture/claude.md) |
| OpenAI embeddings | built, not measured | [decision](checks/2026-12-16-novara-problems.md#decided-on-16-december-2026) |
| Server, public demo, release | open | [plan](plans/2026-12-15-plan.md) |

## What we have measured

All numbers are interim, from development cases, with Qwen only.

- **Novara acceptance:** 148 of 162 checks in run 3. Most deviations are extra conflicts that are not real.
- **A versus B, checked by code:** B names 106 of 108 expected facts, A 103, and B needs 18 % of the input tokens.
- **Judge:** version 3 rejects all 12 wrong calibration answers and 2 of 99 correct ones, on the cases it was developed on. Its citation verdict changed for 12 of 70 answers in a repeat. Not frozen.
- **Retrieval with B:** the challenge is complete at 67 of 67 passages. The stress pack has 38 of 54, counterevidence 7 of 18, precedence evidence 1 of 6. This is the gap the knowledge layer is meant to close.

## In progress

Nothing is running. Lisa evaluates the state and plans again before anything starts.

## Next

Every paid run needs its own release by Lisa, per use case (`pnpm claude:freigeben`). The default is zero.

- Finish the judge: grade the last 50 calibration answers, apply the acceptance rule, freeze it (about 13 minutes on LisaPC)
- Check the frozen judge on the independent validation sample of 40 answers
- Real Claude run in three steps: single calls checked against reported usage, pairs (`versuch:gegenpruefung`), then documents 03, 04 and 08 in the app. Estimated $0.15 to $0.30. The code stops at $1 in total
- Audit what the knowledge layer adds on the stress pack (C/D, estimated 20 to 30 minutes, not measured)

## Open questions for Lisa

- The total limit of $1 reserves the worst case, so Sonnet calls are refused well before $1 is spent. Keep it for the first run, or raise it for measurement A versus B?
- Which comes first: the judge, the C/D audit, or the real Claude run?
- Run the original judge on 40 answers, on all 240, or not at all? We recommend 40.
- Does the C/D audit get a new go-ahead?
- Does Claude become the final judge, so that judge and answer model differ? This needs a key and a budget.

## To do

- [ ] T6: evaluate the filled-in validation sample, only after the judge is frozen
- [ ] T7: measure A versus B with Claude, independent judge, three runs
- [ ] T8: finish and freeze the judge
- [ ] T9: change the default LisaPC address, `lisa-linux.local` does not resolve from the Mac, `lisapc.lan` does
- [ ] T16: fill the `TBD before release` placeholders in README and benchmarks
- [ ] T17: closing part of the journal before hand-in
- [ ] T20: end-to-end test against the real server, with restart and at 390 px
- [ ] T21: blinded holdout sample, 20 questions with B and D

## Later

- Classify up to 3 statements per call ([plan](plans/2026-12-16-bundled-classification.md)). Parked by Lisa on 2026-12-16. Dry run and comparison script are built (`pnpm versuch:buendel`), no model has been called. The real input is 48.6 % of today's for this step. Measure only once the input of the classification is settled: a small run on the labelled passages first (one round, estimated 11 minutes on LisaPC), then three full rounds (estimated a good 2 hours). Each needs a go-ahead by Lisa
- Candidate selection: in the replayed import it never offers two labelled conflicts (`homeoffice-tage-kassel`, `reise-bahnklasse`), so no model gets to judge them
- Trial of C and D on six development cases, after the audit result
- Development benchmark of A, B, C and D with repetitions
- Holdout, exactly once, when everything is frozen
- OpenAI embeddings and parallel model calls, then server, public demo, final README and report
- Research question: does structured knowledge narrow the gap between small and large models?

## Not planned

- User separation. This is a single-user prototype.
- Speed work that only helps LisaPC.
- Pair comparison (T12) as a separate run on LisaPC, and three full Novara acceptance runs.

## Fixed rules

- `evals/holdout/` stays closed until the holdout run.
- The baseline `baseline-ab-qwen` is never changed.
- No external API calls without a release for that use case. Knowledge extraction with a paid model never starts by itself.
- One run at a time on LisaPC, agreed between the sessions.
