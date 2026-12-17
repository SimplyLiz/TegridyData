# Status and limitations

As of 17 December 2026. TegridyData is a prototype: a notebook for company documents whose answers can be checked against the original, and which shows contradictions between documents instead of guessing. This page says what works, what has been measured, and what is known not to work.

## What works

- Notebooks per user: each account sees only its own notebooks. Every route checks the owner, and a test shows that a second user gets nothing ([phase-1.md](architecture/phase-1.md)).
- Upload of PDF, DOCX, Markdown and text. Answers cite passages, and a citation opens the original with the quoted passage highlighted.
- Follow-up questions, chats, versions of a document ([phase-2.md](architecture/phase-2.md)).
- Knowledge layer: statements are extracted, compared across documents, and contradictions or supersessions are shown with their evidence ([phase-3.md](architecture/phase-3.md)). A "supersedes" or "compatible" relation needs a quote that states it, otherwise the pair stays an open conflict (`settle` in `src/claims/relate.ts`).
- Claude as the production model, with a hard cost limit enforced in code: $15 in total and $5 per account ([claude.md](architecture/claude.md#cost-limit)). With a paid model nothing is evaluated without the user starting it (`src/claims/queue.ts`).
- No self-registration. Accounts are created by the operator (`pnpm konto anlegen`).
- Deployment with Docker behind Caddy with HTTPS ([deploy.md](user/deploy.md)). The image starts with the Novara demo notebook, and every account gets its own copy.

## What has been measured

All numbers come from development cases. Unless stated otherwise the model is a local one (Qwen), so they do not carry over to Claude. Answer figures (all documents in context against search) are in [benchmarks.md](user/benchmarks.md). The knowledge layer so far:

| Result | Value | Label |
|---|---|---|
| Novara acceptance, run 3 | 148 of 162 checks | measured, most deviations are false conflicts ([report](checks/2026-12-16-novara-problems.md)) |
| Novara with V2 and thinking in the second check | false relations 5 → 0, the €54/€62 relations kept | one run ([night run](checks/2026-12-17-night-run.md)) |
| Answers with the knowledge layer (D) against search only (B), 40 cases | 5 better, 2 slightly worse, the rest equal | one run, read by Claude, not blind ([night run](checks/2026-12-17-night-run.md)) |
| Stress pack: counterevidence found without (B) and with the knowledge layer (C) | 7 and 15 of 18 | **preliminary**: 24 of 42 documents processed, 3 of the 15 came from a wrong conflict ([audit](checks/2026-12-16-retrieval-audit.md)) |

There is no claim that TegridyData is better than NotebookLM, and none that the knowledge layer improves answers. Neither was measured. The evaluation rules, including the held-out cases that have not been opened, are in [PROTOCOL.md](evaluation/PROTOCOL.md).

## Known limitations

- The knowledge layer still reports some false conflicts, and candidate selection misses some real ones ([night run](checks/2026-12-17-night-run.md)).
- Technical gaps are listed where they belong: [phase-1.md](architecture/phase-1.md#known-gaps) (PDF, browsers), [phase-2.md](architecture/phase-2.md#known-gaps) (DOCX, section questions, versions), [claude.md](architecture/claude.md#not-checked-yet) (Claude), [benchmarks.md](user/benchmarks.md#limits) (measurement).

## Future work

Open research questions are in [future-work.md](future-work.md): identifier bridges and conditional conflicts in the knowledge model, an independent judge and the held-out evaluation, speed and cost of the comparison step, and whether structured knowledge narrows the gap between small and large models.
