# Roadmap

As of 17 December 2026. **Release mode:** we finish the prototype and hand it in. The architecture is frozen. Everything that is research has moved to the [research backlog](RESEARCH-BACKLOG.md).

This page is the single place for status and open work. How we got here is in the [journal](journal.md), the technical reference in [architecture/](architecture/), the evaluation rules in [evaluation/PROTOCOL.md](evaluation/PROTOCOL.md). rubik reads the sections "Next" and "Later" and every open checkbox on this page, at most five bullets per section.

## Goal

Someone at Everlast opens a link and finds a small, finished product: a notebook for company documents whose answers can be checked against the original, and which shows contradictions between documents instead of guessing.

**Rule for every further change:** it has to make the hand-in more reliable, more usable or more complete. Otherwise it goes to the backlog.

## Next

- Acceptance on the server at <https://tegridydata.lisawelsch.com>, including restart and phone width (sections 3 and 4)
- Claude on whole documents: the app test with Novara 03, 04 and 08 is [prepared, not run](checks/2026-12-16-app-test-03-04-08.md)
- Evaluate the development run A to D from 2026-12-17 (raw data in `experiments/variants/results/2026-12-17T02-04-27.294Z.jsonl`, no report yet)
- Closing part of the journal (T17), then the hand-in

## Release checklist

### 1. Claude in production
- [x] Single calls with Haiku and Sonnet succeed, counted cost matches the reported usage
- [x] Fixed pairs checked with Claude ([result](checks/2026-12-16-second-check-causes.md)). False and missed conflicts are reported separately
- [x] If false "supersedes" relations remain: exactly one attempt with the narrower definition, checked on the same labelled pairs. Done with V1 on Sonnet; the app now uses V2 with thinking, measured with Qwen only ([night run](checks/2026-12-17-night-run.md))
- [x] Relations without sufficient evidence are never settled knowledge: "supersedes" and "compatible" need a quote that states it, otherwise the pair stays an open conflict (`settle` in `src/claims/relate.ts`). "To be clarified" is not passed to the answer model (`src/answer/knowledge.ts`)
- [x] Budget for the public demo: $15 in total and $5 per account, enforced in code ([claude.md](architecture/claude.md#cost-limit))
- [ ] With Claude as the knowledge model, every document is still started by hand, so a visitor's own upload is not evaluated by itself. Keep or change: see "Decisions for Lisa"

### 2. Deployment
On the Hetzner server, with OpenAI embeddings ([decision](decisions/0001-embeddings.md)). Setup: [deploy.md](user/deploy.md).
- [x] Domain: `tegridydata.lisawelsch.com`
- [x] HTTPS through Caddy, `ANCS_TRUST_PROXY=1` in the image, secure cookie (default), keys in `deploy/.env` on the server, not in the repository
- [x] Novara notebook prepared: the image starts with the demo, every account gets its own copy. No fixed answers and no rules for single documents
- [ ] OpenAI embeddings: the cost brake covers them; search checked with them once
- [ ] Data folder and cost count survive a restart and a new deployment (both are Docker volumes), backup tried once

### 3. Requirements of the assignment
The nine requirements and their evidence are in [PROTOCOL.md, section 7](evaluation/PROTOCOL.md#7-product-requirements). Open against the real server:
- [x] Requirement 7, each user sees only their own notebooks (decided by Lisa on 2026-12-16). Every route checks the owner, a test proves that a second user gets nothing
- [ ] Notebooks, follow-up questions, reload and restart (1, 5, 6, T20)
- [ ] Broken file, no matching passage and Claude not reachable give an understandable message (8)
- [ ] The whole flow at 390 px (9, T20)

### 4. Acceptance on the server
One complete pass, every deviation is written down:
- [ ] Create a notebook, upload a PDF, ask, open the original passage, ask a follow-up question
- [ ] See a conflict, add the clarification, follow the change, deselect the clarification again
- [ ] The same with a document that does not belong to the demo
- [ ] Reload, restart, phone
- [ ] Visual pass: no unfinished corners, consistent wording

### 5. Documentation
- [x] README: product and access, architecture, installation, security, requirements, results, limits, test commands
- [x] T16: no `TBD before release` left in the documentation
- [ ] T17: closing part of the journal (the last entry is 24, from 16 December)
- [ ] The knowledge-layer results (Novara, stress pack, B against D) are not in [benchmarks.md](user/benchmarks.md) yet, only below
- [x] No claim of being better than NotebookLM, and no claim that the knowledge layer improves answers. Neither was measured

## Decisions for Lisa

- **Automatic evaluation on the server.** With Claude as the knowledge model, each document waits for a click on "Wiederholen". Keep this for the public demo, or let uploads start by themselves under the $5 account limit?
- **Claude on the server.** Which models are switched on in `/admin`, and how much is released per use case (`pnpm claude:freigeben`).

## What we can already show

Development cases, Qwen only. The answer figures (all documents against search) are in [benchmarks.md](user/benchmarks.md). The knowledge layer so far:

| Result | Value | Label |
|---|---|---|
| Novara acceptance, run 3 | 148 of 162 checks | measured, most deviations are false conflicts ([report](checks/2026-12-16-novara-problems.md)) |
| Novara with V2 and thinking in the second check | false relations 5 → 0, the €54/€62 relations kept | one run ([night run](checks/2026-12-17-night-run.md)) |
| Answers with the knowledge layer (D) against search only (B), 40 cases | 5 better, 2 slightly worse, the rest equal | one run, read by Claude, not blind ([night run](checks/2026-12-17-night-run.md)) |
| Stress pack: counterevidence found without (B) and with the knowledge layer (C) | 7 and 15 of 18 | **preliminary**: 24 of 42 documents processed, 3 of the 15 came from a wrong conflict ([audit](checks/2026-12-16-retrieval-audit.md)) |

## Known gaps

Technical gaps that stay in the release are listed where they belong: [phase-1.md](architecture/phase-1.md#known-gaps) (PDF, browsers), [phase-2.md](architecture/phase-2.md#known-gaps) (DOCX, section questions, versions), [claude.md](architecture/claude.md#not-checked-yet) (Claude), [benchmarks.md](user/benchmarks.md#limits) (measurement).

## Later

After the hand-in, details in the [research backlog](RESEARCH-BACKLOG.md):

- Knowledge model: identifier bridges, conditional conflicts, alternative derivations, conflicts between more than two statements
- Evaluation: judge (T6, T8), A against B with Claude (T7), C and D, holdout (T21)
- Speed and cost: bundled classification, parallel calls
- Research question: does structured knowledge narrow the gap between small and large models?

## Fixed rules

- `evals/holdout/` stays closed.
- The baseline `baseline-ab-qwen` is never changed.
- No paid call without a release by Lisa for that use case. No session raises a limit by itself.
- No push and no pull request without asking.
- No large schema change and no new large experiment before the hand-in.
- Use the existing branches. One run at a time on LisaPC, agreed between the sessions.
