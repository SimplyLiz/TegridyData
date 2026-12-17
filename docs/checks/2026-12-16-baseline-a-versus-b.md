# Baseline A versus B with Qwen

As of 2026-12-16 · Qwen4-35B-A3B on the local test machine as answer model and as judge · 40 development cases, three runs, temperature 0 · answers produced with code `8dd077a`

**Result:** B names slightly more of the expected facts, cites slightly more of the expected evidence, is almost twice as fast and needs 18 % of the input tokens. Whether B gives better answers is open: the stricter judge rejects correct answers too, so its "Correct" row is not a result yet. The numbers do not apply to Claude.

## Checked by code
These rows do not depend on the judge.

| Measure | A: all documents | B: the app's search |
|---|---|---|
| Failed or incomplete answers | 0 of 120 | 0 of 120 |
| All fact groups in the text | 103 of 108 | 106 of 108 |
| Pieces of evidence in the context | 228 of 228 | 225 of 228 |
| Pieces of evidence cited | 203 of 228 | 212 of 228 |
| Invalid citations | 1 of 423 | 1 of 430 |
| Input tokens | 1,387,266 | 253,125 |
| Duration, median | 8.8 s | 4.8 s |

Other programs were running on the Mac during the measurement.

## From the judge, provisional

| Measure | A | B |
|---|---|---|
| Correct | 88 of 120 | 83 of 117, plus 3 not assessable |
| Conflicts detected | 16 of 21 | 17 of 21 |
| False conflicts | 3 of 84 | 4 of 84 |
| Correct abstentions | 12 of 12 | 12 of 12 |

## How far the judge can be trusted
- The new judge no longer makes the four known mistakes of the old one (`docs/checks/2026-12-15-a-versus-b.md`). It was sharpened on exactly these cases, so this is no independent proof.
- It is now too strict in places. Of twelve rejected answers read by hand, several rejections are clearly wrong:
  - `produkt-stromverbrauch` B, run 1: lists an error and adds "(Kein Fehler)", no error. The entry still counts.
  - `produkt-anzugsmoment` A, all three runs: value and supersession are right, only the name of the service bulletin is missing.
  - `service-terminabsage-kosten` B, all three runs: the answer rightly says that no fee is stated.
- Other rejections are justified, for example an invented contradiction between two deadlines in `reise-eigenes-auto` A, run 3.
- The error rate is not known. One failed criterion is enough for "not correct", so single wrong verdicts weigh heavily.
- Support could not be assessed for 8 answers from A and 7 from B, because the output had the wrong form twice.

## What follows

Update, 16 December, 13:30: for the current state see the [judge calibration](2026-12-16-judge-calibration.md). The list below is the original plan.

1. The blind sample (`….stichprobe.md` next to the raw data) is filled in by hand, the key is opened afterwards.
2. Only then is the judge adjusted, and the same answers are graded again. The answers themselves stay frozen.
3. The sample was drawn without looking at the verdicts. Measuring the strictness additionally needs a look at the rejected answers.

## Raw data
`experiments/variants/results/2026-12-15T22-33-41.547Z*`, judge prompt `e03ed6af`, tag `baseline-ab-qwen`. Ten judge requests failed with `ETIMEDOUT` and were repeated. Setup and commands: `docs/architecture/measurement.md`.

Without known conflicts, later versions of the app send the same answer prompt as this baseline. Search and splitting have not changed since (compared up to `15b4d0b`).
