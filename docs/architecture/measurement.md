# Measuring the variants

As of 2026-12-17. Implements section 8 of the [plan](../plans/2026-12-15-plan.md). Code: `experiments/variants/`. B against D ran once on the development cases ([night run](../checks/2026-12-17-night-run.md)); a run of A to D with three runs (`results/2026-12-17T02-04-27.294Z.jsonl`) is not evaluated yet.

Hypotheses, metrics, grading and the rules for the holdout: [evaluation protocol](../evaluation/PROTOCOL.md).

## Setup
Model, prompt and quote checking are the same, only the passages differ, and in D the conflict notes (`variants.ts`):
- **A**: all active documents in full, one passage per document.
- **B**: the app's search with `TOP_K` from `answers.ts`.
- **B-ohne-stichworte** (B without keywords): like B, but vector search only. Runs only on request.
- **C**: B, plus the passages of known conflicts that the search missed, appended as ordinary passages. Development cases only.
- **D**: the same passages, sent as the app sends them: in the conflict section, with the conflict notes. Without a known open or resolved conflict, C and D send exactly B's request.

C and D need extracted and compared documents. The app's own queue does this before the first question, with the answer model. The result stays in `results/<run>.wissen/` (not in git), so `--weiter` continues with the same knowledge instead of extracting it again. If a document fails even after `--weiter`, there is no measurement with C or D. The database in that folder also holds tokens and duration per document.

A further variant is a function "case → passages" in `VARIANTS`. The documents go through the real import, for A and B into a temporary folder. If the extracted text differs from the original, the run aborts, because otherwise the evidence locations would shift.

## Commands
Steps 1 and 2 need `LISAPC_URL` and `LISAPC_API_KEY` in the environment, and `NODE_EXTRA_CA_CERTS` if the model server uses its own certificate. Step 1 also needs Ollama with `bge-m3`.

1. `pnpm versuch:varianten [--varianten A,B] [--laeufe 3] [--faelle N|id,id] [--teil dev|holdout] [--weiter <file>]`: writes every answer to `results/` immediately. `--faelle` takes a number, spread over the families, or case IDs. `--weiter` repeats what failed and fetches what is missing. Options not named again are kept. The variants rotate from case to case. `--teil holdout` opens the holdout, refuses C and needs committed code; steps 2 and 3 read the split from the file.
2. `pnpm versuch:varianten:bewerten <file>`: puts the verdicts alongside, one file per judge and prompt. Calling it again resumes. At the end, `….stichprobe.md` is created for the manual check, and `….schluessel.json` with variants and the judge's verdicts. The sample itself shows neither.
3. `pnpm versuch:varianten:auswerten <file> [--urteile <file>]`: tables on the console, also without verdicts.

**Retrieval audit without answers:** `node experiments/variants/audit.ts <challenge|stress>` checks which evidence B's context contains, needs only Ollama. With `--wissen` it also extracts the knowledge (on the local test machine) and reports what C adds and which notes D gives. Progress goes to `results/audit-….wissen.log`, the knowledge is kept and reused. Result: [retrieval audit](../checks/2026-12-16-retrieval-audit.md).

After a run with C or D, `node experiments/variants/kette.ts <file>` writes `<file>.kette.md`, without network: for each case the claims at the expected evidence, the stored relations, conflicts, added passages, notes, answers and citations. It also lists every conflict found and how often C and D send a different request than B.

## Counting rules
- Failed answers stay in the denominator. Anything that cannot be graded counts as neither right nor wrong and is listed separately.
- If one search path fails in B, the answer counts as failed. The app would answer with the other path, which here would measure the outage.
- `requestHash` is the hash of the text sent to the model. Equal hashes mean the same request, not necessarily the same answer.
- An evidence location counts as found or cited if a passage or quote touches it.
- First character and duration count from the question, so they include the search.
- The judge sees question, answer, quotes and document titles, never variant or run. For status and support, it does not see the expected answer.
- For each answer it gives six partial verdicts in separate requests: status, missing essential information, false claims (including invented contradictions and wrong calculations), restrictions respected, conclusion permissible, support per section (yes, partly, no).
- "Correct" is derived from these by the code (`isCorrect` in `format.ts`): status as expected, nothing missing, nothing false, restrictions not violated, conclusion permissible. A single "no" is enough for "not correct". Otherwise a missing partial verdict makes "correct" not gradable.
- Support does not count towards "correct". An extra claim that neither the expected answer nor the quotes touch therefore shows up only there.
- Each criterion has a row of its own. For the restrictions, only answers where there are any count, plus failed ones.
- The request sends the required form along as a JSON schema, and zod checks it anyway. After two wrong attempts the partial verdict is not gradable.
- Verdicts from before this counting method can no longer be evaluated, the answers have to be graded again.

## Limits
- The numbers from Qwen do not apply to Claude.
- If Qwen grades its own answers, that is not an independent verdict. Hence the manual sample.
- The corpus has about 41,000 characters and fits entirely in the context. The measurement does not show how A fares with large collections.
- A almost always sends the same beginning of text. The server's prompt cache therefore favours A in duration.
- The model runs at temperature 0. Three runs therefore show only how much the server fluctuates, not the spread with freer sampling.
- In all 12 development cases with a real conflict or supersession, B already finds both sides, within its first five passages. They show what the notes in D do, but hardly what the added passages in C do.
- Measurement is on the development cases only.
