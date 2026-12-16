# Handoff: evaluation

As of 2026-12-16, 12:40. `docs/HANDOFF.md` covers the product build, this file only the evaluation. Rules and metrics: [PROTOCOL.md](PROTOCOL.md). Audit result: [retrieval audit](../checks/2026-12-16-retrieval-audit.md). Harness: [measurement.md](../architecture/measurement.md).

## Status

- Worktree `/Users/lisa/Projects/Everlast-evaluation`, branch `evaluation`. Everything is committed, nothing is pushed. `pnpm check` was green on `d533937` (955 passed, 1 expected fail); since then only documentation has changed.
- **Retrieval audit, B only, no language model:** the challenge has 66/66 readable evidence passages in B's context, so C has nothing to add there. The stress pack has 38/54, counterevidence 7/18, precedence evidence 1/6, and no gaps in the 12 controls.
- **Nothing has been measured on C or D yet.** `audit.ts --wissen` has not been run, and `kette.ts` has only been tested with fake models.
- **Novara fix** (`3edbc3c`) is merged. Acceptance run 3: 148/162, exit 1. No comparison failed. What remains is mostly unexpected extra conflicts, which are a risk for D.
- **Judge:** branch `richter` at `3e67d28`, not merged. The last saved trial has 12 answers. Session `everlast-qwen` has claimed LisaPC for a calibration with 120 answers, until 13:30. The worktree `Everlast-richter` holds two uncommitted result files that are not ours.

## Approved by Lisa on 2026-12-16

Steps 1 to 3, in this order. Steps 2 and 3 start only once the judge calibration has released LisaPC.

### 1. T18: two-column PDF (no LisaPC needed)

In `experiments/novara-challenge/01_Initial/23_Betriebshandbuch_Relay.pdf` the extraction mixes the two columns line by line, so the evidence for Q34 is not in the text. Start at `findColumns` in `src/extract/pdf-layout.ts:156`. The cause has not been investigated yet.

- Reproduce it first, then fix it in general, with no exception for this document.
- Regression tests in `src/extract/pdf.test.ts`, fixtures in `pdf-fixture.ts`.
- Afterwards run `node experiments/variants/audit.ts challenge` again (local Ollama with `bge-m3`) and check that Q34 is readable and nothing else got worse. Then update the audit page and the note on Q34 in section 9 of the protocol.

### 2. C/D audit on the stress pack (LisaPC, no answers)

```
NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "C/D audit, stress pack" -- \
  node experiments/variants/audit.ts stress --wissen
```

Rough estimate 20 to 30 minutes, derived from the Novara run (178 claims, 23 minutes) and an assumed 150 to 250 claims. The knowledge is stored in `experiments/variants/results/` and reused. No compatible snapshot exists yet.

To report: which of the 11 missing counterevidence passages C adds; for the rest, the stage at which they were lost (extraction, candidate selection, comparison); added passages that are irrelevant or redundant, read by hand; interventions on the 12 controls; displaced evidence; the 18 expected relations and 6 state sequences. Context size is currently counted in characters, tokens are still missing. A pair without a stored relation was never a candidate; compared pairs are always stored, including "ohne Bezug".

### 3. C/D trial on six development cases (LisaPC)

```
NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt keymaster exec LISAPC_API_KEY --reason "C/D trial, dev cases" -- \
  pnpm versuch:varianten --teil dev --varianten B,C,D --laeufe 1 \
  --faelle service-premium-anfahrt,preise-standardpreis-geklaert,preise-neukunde,homeoffice-erreichbarkeit-linz,reise-hotel-teilabloesung,produkt-kaeltemittel
node experiments/variants/kette.ts <answers.jsonl>
```

Check every case from claim to citation. Do not continue silently with incomplete knowledge. Document errors, retries and exclusions.

## After that

1. Merge `richter` once its session has finished. Check the judge on real D answers with conflict notes, then freeze it (prompt hash, model configuration, schema, limits).
2. Development benchmark A/B/C/D with the repetitions and rotating order from the protocol. Do not overwrite the frozen baseline.
3. T21: blinded holdout sample, 20 questions × B and D, run 1, 40 answers, key kept separately.
4. Holdout exactly once with A, B and D, when all preconditions are met.
5. T20: end-to-end run against the real server (restart, 390 px, errors).
6. Final report in English. Optional and separate: the hallucination series.
7. Small: `audit.ts` is not described in `docs/architecture/measurement.md` yet.

## Set by Lisa

- **Single-user prototype.** User separation is not on the roadmap.
- No new worktree: creating one was declined. Work in the existing one.
- No push and no PR without asking. No external API keys without explicit approval.
- Use LisaPC only in agreement with the other sessions, and do not interrupt running experiments or overwrite other sessions' work.
- Do not read, search or optimise against holdout content.
- Gold evidence is used only in the evaluator for comparison afterwards, never for candidate selection, context or answers.
- Do not weaken B. No extra infrastructure where the existing harness is enough.
- ChatGPT does not get the key of the blinded sample. Its ratings stay unchanged and are not ground truth.

The full original assignment for the evaluation (sections 1 to 17) is in the transcript `~/.claude/projects/-Users-lisa-Projects-Everlast/24529c75-f10a-45e2-b5cf-9e989846eb5c.jsonl`.
