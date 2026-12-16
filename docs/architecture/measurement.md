# Measuring the variants

As of 2026-12-15. Implements section 8 of the plan, so far for A and B. Code: `experiments/variants/`.

Hypotheses, metrics, grading and the rules for the holdout: [evaluation protocol](../evaluation/PROTOCOL.md).

## Setup
Model, prompt and quote checking are the same, only the passages differ (`variants.ts`):
- **A**: all active documents in full, one passage per document.
- **B**: the app's search with `TOP_K` from `answers.ts`.
- **B-ohne-stichworte** (B without keywords): like B, but vector search only. Runs only on request.

A further variant is a function "case → passages" in `VARIANTS`. The documents go through the real import into a temporary folder. If the extracted text differs from the original, the run aborts, because otherwise the evidence locations would shift.

## Commands
Steps 1 and 2 are preceded by `NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "…" --`. Step 1 also needs Ollama with `bge-m3`.

1. `pnpm versuch:varianten [--varianten A,B] [--laeufe 3] [--faelle N] [--weiter <file>]`: writes every answer to `results/` immediately. `--weiter` repeats what failed and fetches what is missing. Options not named again are kept.
2. `pnpm versuch:varianten:bewerten <file>`: puts the verdicts alongside, one file per judge and prompt. Calling it again resumes. At the end, `….stichprobe.md` is created for the manual check, and `….schluessel.json` with variants and the judge's verdicts. The sample itself shows neither.
3. `pnpm versuch:varianten:auswerten <file> [--urteile <file>]`: tables on the console, also without verdicts.

## Counting rules
- Failed answers stay in the denominator. Anything that cannot be graded counts as neither right nor wrong and is listed separately.
- If one search path fails in B, the answer counts as failed. The app would answer with the other path, which here would measure the outage.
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
- Measurement is on the development cases only.
