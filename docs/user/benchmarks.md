# Tests and benchmarks

[← README](../../README.md)

Tests check whether the code works correctly (counted on 17 December 2026). Benchmarks check how good search and answers are. All benchmark figures are interim results from development, from 15 and 16 December 2026, with the local Qwen4-35B-A3B. Claude has not been measured as the answer model.

## Automated tests

| Type | Scope | Covers |
|---|---|---|
| Unit, property and integration | 1,120 tests | Extraction, quote positions including umlauts and emoji, search, import, login, knowledge states |
| Browser (Playwright, Chromium) | 39 tests | Upload, questions, jumping to citations, notebooks, chats, admin area |

The browser tests run against a simulated server, or against a real one if you choose. No test needs an API key. They run in Chromium only; Safari and Firefox are checked by hand at most.

```sh
pnpm check                              # types, style, tests
pnpm exec playwright install chromium   # once
pnpm e2e                                # browser
```

## Benchmark cases
60 questions about documents from the fictional company Norvelt and excerpts from public texts, with expected answers and evidence defined in advance. **40 are for development, 20 are held out and have not been used for any measurement.**

| Category | Development | Held out |
|---|---|---|
| Simple facts | 8 | 4 |
| Answer spread over several documents | 7 | 3 |
| Real conflicts | 7 | 3 |
| Apparent conflicts | 7 | 3 |
| Superseded statements and periods of validity | 5 | 3 |
| Not answerable | 4 | 3 |
| Instructions hidden in a document | 2 | 1 |

There are six more document pairs with known changes for the knowledge diff. It has not been measured yet.

## Answers: all documents or search
40 development cases, three runs each.

| Metric | All documents | App search | Judged by |
|---|---|---|---|
| All expected facts stated | 103 of 108 | 106 of 108 | Code |
| Evidence in the context | 228 of 228 | 225 of 228 | Code |
| Evidence cited | 203 of 228 | 212 of 228 | Code |
| Invalid quotes | 1 of 423 | 1 of 430 | Code |
| Input tokens | 1,387,266 | 253,125 | Code |
| Median time | 8.8 s | 4.8 s | Code |
| Answer correct | 88 of 120 | 83 of 117, plus 3 not assessable | Language model |
| Conflicts detected | 16 of 21 | 17 of 21 | Language model |
| False conflicts | 3 of 84 | 4 of 84 | Language model |

The last three rows are weak evidence: the same model answers and judges, and the judge [rejected 18 of 99 correct answers](../checks/2026-12-16-judge-calibration.md). [Full report](../checks/2026-12-16-baseline-a-versus-b.md), [first run with its mistakes](../checks/2026-12-15-a-versus-b.md)

## Answers with the knowledge layer
A first look, not a measurement: on 17 December the 40 development cases were answered once with the app's search alone and once with the conflict notes of the knowledge layer added. Read by Claude, which knew which variant was which: 5 answers better, 2 slightly worse, the rest equal, at 25 % more input tokens. This does not show that the knowledge layer improves answers. [Report](../checks/2026-12-17-night-run.md)

## Search
bge-m3, 132 passages, 76 expected pieces of evidence. The table shows how many appear among the first results.

| Method | First 5 | First 10 | First 20 |
|---|---|---|---|
| Meaning (the basis in TegridyData) | 71 | **75** | 76 |
| Keywords alone | 48 | 58 | 64 |
| Both merged with equal weight | 63 | 68 | 72 |

[All methods compared](../decisions/0002-keyword-search.md)

## Follow-up questions
20 self-written conversations with 36 pieces of evidence. The first 10 results contain 31 of them with the raw follow-up question and all 36 with the rewritten one. Rewriting takes about one second. An earlier run found 35. [Report](../checks/2026-12-15-follow-up-questions.md)

## Real documents
- **Word numbering:** In three real contracts, all 92 list paragraphs match Microsoft Word. Nine more third-party files showed no differences after one fix. If a number cannot be determined reliably, TegridyData shows "-". [Report](../checks/2026-12-15-word-numbering.md)
- **Sections:** Of the 22 sections in a 32-page collective agreement, 19 reach the model in full. Two are too long, and only the beginning of the last one was checked. [Report](../checks/2026-12-15-real-contracts.md)

## Limits
- **Exploratory:** few cases, mostly self-written.
- **Not independent:** the prompt and parser were improved on the development cases. A language model judges whether answers are correct; the manual spot check is still to be done.
- **Small collection:** about 41,000 characters. The results say nothing about large collections.
- **Not transferable:** we will measure again for Claude and OpenAI embeddings.

## Run the benchmarks yourself

| Command | Measures | Needs |
|---|---|---|
| `pnpm versuch:embeddings` | Search by meaning | Ollama |
| `pnpm versuch:stichworte` | Search methods compared | Ollama |
| `pnpm versuch:zitate` | Whether quotes are verbatim | Ollama, language model |
| `pnpm versuch:folgefragen` | Rewriting follow-up questions | Ollama, language model |
| `pnpm versuch:varianten` | All documents versus search | Ollama, language model |

Raw data is in the `results/` folder of each experiment under `experiments/`. Options and counting rules: [benchmark design](../architecture/measurement.md).
