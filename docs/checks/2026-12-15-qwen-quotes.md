# Quotes with the development model

As of 2026-12-15 · Qwen4-35B-A3B (Q4) on the local test machine · 40 development cases, 10 passages from the search by meaning, temperature 0, one run

**Result:** Qwen quotes verbatim well enough to develop answers, streaming and evidence without API costs. In content it makes mistakes. The numbers do not apply to Claude.

| Measure | Result |
|---|---|
| Valid quotes | 139 of 139, of which 1 with the wrong passage number |
| Expected fact groups in the answer text | 54 of 56 |
| Expected pieces of evidence cited | 72 of 76 (75 were among the passages) |
| First character, median | 2.7 s |

Raw data: `experiments/quotes/results/`. Repeat with `pnpm versuch:zitate`.

## What it took
- **First run:** 4 of 169 quotes invalid. All four appeared verbatim in a different passage than the one named. The code therefore also searches there and accepts the quote only if exactly one other passage matches.
- **Second run:** In two answers Qwen closed with `</zitat nr="1">`, and the parser swallowed the rest. It now accepts both forms.
- **Prompt:** Sentences ended with "says No:" and left the content to the quote. A rule and an example against this mostly help, not always.

Parser and prompt were improved on the same cases they were measured on. The 139 of 139 are therefore not independent evidence.

## Observed errors from Qwen
- `preise-standardpreis-offen`: names 62 € as valid although no decision replaces the other, and at the same time speaks of a contradiction.
- `produkt-umgebungstemperatur`: answers "No" despite the contradiction.
- `urlaub-teilurlaub`: does not arrive at 10 days.
- Occasional incomplete sentences and English words.

The fact check only searches for strings. It counts the first two errors as correct.
