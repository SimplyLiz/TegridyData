# Handoff: evaluation

As of 2026-12-16, 14:00. `docs/HANDOFF.md` covers the product build, this file only the evaluation. Rules and metrics: [PROTOCOL.md](PROTOCOL.md). Audit result: [retrieval audit](../checks/2026-12-16-retrieval-audit.md). Harness: [measurement.md](../architecture/measurement.md).

## Status

- Worktree `/Users/lisa/Projects/Everlast-evaluation`, branch `evaluation`. `pnpm check` was green for the T18 fix `fc458fd` (959 passed); since then only documentation has changed.
- **Retrieval audit, B only, no language model:** the challenge has 67/67 evidence passages in B's context (after T18), so C has nothing to add there. The stress pack has 38/54, counterevidence 7/18, precedence evidence 1/6, and no gaps in the 12 controls.
- **C on partial knowledge (24 of 42 documents):** missing evidence 16 → 6, but only 2 of 8 conflicts are real, and C adds passages in 11 of 12 controls. Details in the audit result. Lisa wanted to close the run here, so it was stopped on purpose. D answers are not measured, and `kette.ts` has only been tested with fake models.
- **Novara fix** (`3edbc3c`) is merged. Acceptance run 3: 148/162, exit 1. No comparison failed. What remains is mostly unexpected extra conflicts, which are a risk for D.
- **Judge:** merged to `main`. The calibration rerun was stopped after 70 of 120 answers, and the partial result is saved (`ec9c59a`). No judge version is frozen.

## Steps from 2026-12-16

Lisa paused the LisaPC work on 2026-12-16: evaluate what exists, merge to main, document, then discuss the rest. Step 1 is done. Step 2 ran with Qwen on LisaPC and is closed with an interim result. Step 3 is not approved.

Why Qwen: it does the free preparatory work, because the budget for API tokens is very small. Claude and OpenAI are for small, targeted checks afterwards. The Qwen runs also answer a question of their own: how far can good retrieval improve a weak model? Results with Qwen do not carry over to Claude automatically.

### 1. T18: two-column PDF (done)

Short paragraphs with headings had too many short lines to count as prose, and the large gap between the sections split the columns into even smaller parts. Column detection now also accepts wrapped lines as evidence and bridges a gap when both columns continue at the same edges. The challenge audit is at 67/67, and only Q34 changed. The parser version is now `ancs-2`. Documents that are already imported keep their old text until they are uploaded again.

### 2. C/D audit on the stress pack (closed with an interim result)

The run does not need to be completed before the next decision. The next useful step is fewer wrong conflicts: the newer conflict rules from `main` are now merged here. They change the knowledge version, so the partial state below is not reused and the command starts with all 42 documents. That run shows whether the rules help.

The first attempt ran for 35 seconds and finished 0 documents. Every logged request failed because the Mac could not resolve `lisa-linux.local`, the default host. `lisapc.lan` answered at the same time, so the commands below set `LISAPC_URL`.

```
LISAPC_URL=https://lisapc.lan:8080/v1 NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "C/D audit, stress pack" -- \
  node experiments/variants/audit.ts stress --wissen
```

Rough estimate 20 to 30 minutes, derived from the Novara run (178 claims, 23 minutes) and an assumed 150 to 250 claims. The knowledge is stored in `experiments/variants/results/` and reused. The partial state is in `audit-stress-b683a801-db891df5.wissen`.

The script checks that the server is reachable before it starts. Documents that fail are retried at the end of the same run, for as long as a round completes at least one more. If any are still missing after that, there is no measurement, but the finished knowledge is kept and the same command continues from there. Progress with times, document titles and the exact validation error is in `results/audit-….wissen.log`.

To report: which of the 11 missing counterevidence passages C adds; for the rest, the stage at which they were lost (extraction, candidate selection, comparison); added passages that are irrelevant or redundant, read by hand; interventions on the 12 controls; displaced evidence; the 18 expected relations and 6 state sequences. Context size is currently counted in characters, tokens are still missing. A pair without a stored relation was never a candidate; compared pairs are always stored, including "ohne Bezug".

### 3. C/D trial on six development cases (LisaPC; on hold)

```
LISAPC_URL=https://lisapc.lan:8080/v1 NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "C/D trial, dev cases" -- \
  pnpm versuch:varianten --teil dev --varianten B,C,D --laeufe 1 \
  --faelle service-premium-anfahrt,preise-standardpreis-geklaert,preise-neukunde,homeoffice-erreichbarkeit-linz,reise-hotel-teilabloesung,produkt-kaeltemittel
node experiments/variants/kette.ts <answers.jsonl>
```

Check every case from claim to citation. Do not continue silently with incomplete knowledge. Document errors, retries and exclusions.

## After that

1. Check the judge on real D answers with conflict notes, then freeze it (prompt hash, model configuration, schema, limits).
2. Development benchmark A/B/C/D with the repetitions and rotating order from the protocol. Do not overwrite the frozen baseline.
3. T21: blinded holdout sample, 20 questions × B and D, run 1, 40 answers, key kept separately.
4. Holdout exactly once with A, B and D, when all preconditions are met.
5. T20: end-to-end run against the real server (restart, 390 px, errors).
6. Final report in English. Optional and separate: the hallucination series.
7. Small: `audit.ts` is not described in `docs/architecture/measurement.md` yet.

## Set by Lisa

- **Multi-user.** Decided on 2026-12-16, replaces the earlier single-user scope. Built the same day: accounts, one owner per notebook.
- No new worktree: creating one was declined. Work in the existing one.
- No push and no PR without asking. No external API keys without explicit approval.
- Use LisaPC only in agreement with the other sessions, and do not interrupt running experiments or overwrite other sessions' work.
- Do not read, search or optimise against holdout content.
- Gold evidence is used only in the evaluator for comparison afterwards, never for candidate selection, context or answers.
- Do not weaken B. No extra infrastructure where the existing harness is enough.
- ChatGPT does not get the key of the blinded sample. Its ratings stay unchanged and are not ground truth.

The full original assignment for the evaluation (sections 1 to 17) is in the transcript `~/.claude/projects/-Users-lisa-Projects-Everlast/24529c75-f10a-45e2-b5cf-9e989846eb5c.jsonl`.
