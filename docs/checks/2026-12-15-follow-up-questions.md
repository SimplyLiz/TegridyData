# Rewriting follow-up questions

As of 2026-12-15 · Qwen4-35B-A3B on the local test machine · 20 self-written conversations on development cases, 36 pieces of evidence, 132 passages, search by meaning only

**Result:** Rewritten, all evidence is found among the first 10. With the raw follow-up question, 5 are missing. The numbers do not apply to Claude.

| Searched with | k=1 | k=3 | k=5 | k=10 | MRR |
|---|---|---|---|---|---|
| Raw follow-up question | 16 | 27 | 30 | 31 | 0.790 |
| Rewritten | 19 | 30 | 33 | 36 | 0.877 |
| The case's fully worded question | 19 | 34 | 36 | 36 | 0.917 |

- It helps most with terse questions. Worst rank of the evidence: "Und in Linz?" (And in Linz?) 41 → 3, "Und für Neukunden?" (And for new customers?) 31 → 2, "Und die an der Decke?" (And the ones on the ceiling?) 20 → 2.
- The five questions that were already understandable on their own stayed word for word the same in the first run.
- It costs about one second before the search, only for follow-up questions.

Raw data: `experiments/followups/results/`. Repeat with `pnpm versuch:folgefragen`.

## Limits
- The conversations and the prompt come from the same author. The prompt was not changed after the measurement.
- Individual pieces of evidence slip, for example for "Wird es billiger, wenn er 25 davon hat?" (Does it get cheaper if he has 25 of them?) from rank 2 to 5 in the first run.
- For "Wo ruft der am Sonntag an?" (Where does he call on Sunday?), Qwen left out the word "Premium".
- Three runs did not give the same numbers despite temperature 0. The table shows the last one. In the first, one request failed with `fetch failed`, cause unknown, and it did not occur again. There the value for k=10 was 35.
