# Development process

TegridyData was built in about three days, from 15 to 17 December 2026, with AI coding agents (Claude Code) doing most of the implementation. This page says how the work was organised, what the agents did, and what was decided and checked by a person.

## My role

<!-- TODO (Lisa): two or three paragraphs in your own words. Suggested points:
     - what you designed yourself (product goal, the conflict-handling idea, the measurement design)
     - which decisions you made during the build (examples are in the journal wherever it says "the operator": stopping runs, parking the bundled classification, refusing a documentation-only warning, the $1 lease instead of $5, the cost limits)
     - what you reviewed yourself (code, reports, measurements) and what you did not
     - where you overruled or corrected an agent -->

## How the work was organised

- **Design first.** The [design](design.md) was written before the first line of code, reviewed twice externally, and then frozen: during the build only concrete errors were fixed, with no further planning rounds. Where the build deviated from it is recorded in the [journal](journal.md#turning-points).
- **One branch per piece of work.** Phases and side tracks (evaluation, admin, multi-user, cost limits, deployment) ran on their own branches in separate git worktrees, often in parallel, and were merged into `main` when they were done.
- **Contracts and tests before features.** Each phase starts with a written contract in [`architecture/`](architecture/) and typed interfaces in `src/shared/`. CI runs `pnpm check` (types, lint, unit tests) and the browser tests.
- **Experiments before decisions.** Choices such as the embedding model or keyword search were measured first and recorded as [decisions](decisions/). Raw results stay in `experiments/*/results/`.
- **Dated check reports.** Every measurement or investigation has a report in [`checks/`](checks/) with its date, sample size and limits. Interim numbers are labelled as interim, and failures are kept.
- **Handoffs between agent sessions.** Long work was split across agent sessions. Each session left working notes for the next. Those notes were internal and are no longer in the tree; the [journal](journal.md) summarises what they recorded.

## Where agent work has limits

- **Not every reading is blind or human.** Some reference verdicts and comparisons were written by the same Claude session that built the thing being measured. The reports say so where it applies, for example the [judge calibration](checks/2026-12-16-judge-calibration.md) and the B-against-D reading in the [night run](checks/2026-12-17-night-run.md).
- **Paid calls need explicit approval.** No agent could spend money without a release per use case (`pnpm claude:freigeben`), and the limits can only be raised in code ([claude.md](architecture/claude.md#cost-limit)).
- **The held-out cases stay closed.** `evals/holdout/` was not used during development, so it is still available for an independent evaluation ([PROTOCOL.md](evaluation/PROTOCOL.md)).
