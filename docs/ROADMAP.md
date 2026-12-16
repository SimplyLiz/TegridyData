# Roadmap

As of 16 December 2026, evening. **Release mode:** we finish the prototype and hand it in. The architecture is frozen. Everything that is research has moved to the [research backlog](RESEARCH-BACKLOG.md).

How we got here is in the [journal](journal.md), details for sessions are in [HANDOFF.md](HANDOFF.md) (product) and [evaluation/HANDOFF.md](evaluation/HANDOFF.md) (evaluation). Where they disagree with this page, this page is right. rubik reads the sections "Next" and "Later" and every open checkbox on this page, at most five bullets per section.

## Goal

Someone at Everlast opens a link and finds a small, finished product: a notebook for company documents whose answers can be checked against the original, and which shows contradictions between documents instead of guessing.

**Rule for every further change:** it has to make the hand-in more reliable, more usable or more complete. Otherwise it goes to the backlog.

## Next

- Real Claude calls: one each with Haiku and Sonnet, then the fixed pairs, then documents 03, 04 and 08 in the app
- Deployment: server, HTTPS, persistent data, access
- Acceptance on the real server, including restart and phone width
- One attempt against false "supersedes" relations, only if Claude still shows them
- README and documentation, then the hand-in

## Release checklist

### 1. Claude in production
- [ ] Single calls with Haiku and Sonnet succeed, counted cost matches the reported usage
- [ ] Fixed pairs checked with Claude (`pnpm versuch:gegenpruefung`). False and missed conflicts are reported separately
- [ ] If false "supersedes" relations remain: exactly one attempt with the narrower definition, checked on the same labelled pairs. Then stop, whatever the result
- [ ] Relations without sufficient evidence appear as "to be clarified", never as settled knowledge, neither in the app nor in what the answer model receives
- [ ] Budget for the public demo: the $1 total limit and the manual start of each document were made for development. With them, a visitor's own upload is not evaluated by itself, and answers stop once the limit is reached

### 2. Deployment
- [ ] Server and domain chosen
- [ ] Embeddings for the server chosen: bge-m3 needs Ollama there, OpenAI needs a key and a budget
- [ ] HTTPS, `ANCS_TRUST_PROXY=1`, secure cookie, keys not in the repository
- [ ] Data folder and cost count survive a restart and a new deployment, backup tried once
- [ ] Novara notebook prepared. No fixed answers and no rules for single documents

### 3. Requirements of the assignment
The nine requirements and their evidence are in [PROTOCOL.md, section 7](evaluation/PROTOCOL.md#7-product-requirements). Open against the real server:
- [ ] Requirement 7, each user sees only their own notebooks: **decision by Lisa**, see below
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
- [ ] README: product and access, architecture, installation, security, requirements, results, limits, test commands
- [ ] T16: replace every `TBD before release` with a measured number, or remove the row. Count the tests freshly
- [ ] T17: closing part of the journal
- [ ] No claim of being better than NotebookLM, and no claim that the knowledge layer improves answers. Neither was measured

## Decisions for Lisa

- **User separation.** The assignment asks for a login "so that each user sees only their own notebooks". So far it was left out on purpose, as a single-user prototype. Either it is built for the release, or the README names it as a deliberate limit.
- **Budget.** An amount for the Claude test, and one for the public demo.
- **Server, domain and embeddings.**

## What we can already show

Development cases, Qwen only. Every row keeps its label in the README.

| Result | Value | Label |
|---|---|---|
| Expected facts named, search (B) against all documents (A) | 106 against 103 of 108 | checked by code |
| Pieces of evidence that the search brings to the model | 225 of 228 | checked by code |
| Input tokens, B compared with A | 18 % | measured |
| Novara acceptance, run 3 | 148 of 162 checks | measured, most deviations are false conflicts |
| Stress pack: counterevidence found without (B) and with the knowledge layer (C) | 7 and 15 of 18 | **preliminary**: 24 of 42 documents processed, 3 of the 15 came from a wrong conflict |

Sources: [A against B](checks/2026-12-16-baseline-a-versus-b.md), [retrieval audit](checks/2026-12-16-retrieval-audit.md), [Novara](checks/2026-12-16-novara-problems.md).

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
