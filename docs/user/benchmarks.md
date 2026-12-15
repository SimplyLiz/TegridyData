# Tests and benchmarks

[← README](../../README.md)

Tests check whether the code works correctly. Benchmarks check how good search and answers are. All figures are from 15 December 2026. The linked reports are in German.

## Automated tests

| Type | Scope | Covers |
|---|---|---|
| Unit, property and integration | 624 tests, all passing | Extraction, quote positions including umlauts and emoji, search, import, login, knowledge states |
| Browser (Playwright, Chromium) | 25 tests, all passing | Upload, questions, jumping to citations, notebooks, chats, admin area |

The browser tests run against a simulated server, or against a real one if you choose. No test needs an API key. Safari and Firefox have not been tested.

```sh
pnpm check                              # types, style, tests
pnpm exec playwright install chromium   # once
pnpm e2e                                # browser
```

## Benchmark cases
60 questions about documents from the fictional company Norvelt and excerpts from public texts, with expected answers and evidence defined in advance. **40 are for development, 20 stay sealed until the final evaluation.**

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
Qwen4-35B-A3B, 40 development cases, one run.

| Metric | All documents | Axiom's search | Judged by |
|---|---|---|---|
| All expected facts stated | 32 of 36 | 36 of 36 | Code |
| Evidence in the context | 76 of 76 | 75 of 76 | Code |
| Evidence cited | 69 of 76 | 71 of 76 | Code |
| Invalid quotes | 0 of 140 | 0 of 141 | Code |
| Input tokens | 462,422 | 84,375 | Code |
| Median time | 8.9 s | 4.9 s | Code |
| Answer correct | 36 of 39, 1 could not be judged | 39 of 40 | Qwen4 |
| Conflicts detected | 5 of 7 | 6 of 7 | Qwen4 |
| False conflicts | 0 of 28 | 2 of 28 | Qwen4 |

**What went wrong**
- With search, Qwen4 reported two conflicts that don't exist. In one case it miscalculated, in the other it treated net and gross prices as contradictory.
- Asked about the permitted ambient temperature, it picked one side in both variants, although the sources contradict each other.
- The judge was too lenient: it counted both answers with invented conflicts as correct. We have since made it stricter but have not judged the answers again.

[Full report](../checks/2026-12-15-a-versus-b.md)

## Search
bge-m3, 132 passages, 76 expected pieces of evidence. The table shows how many appear among the first results.

| Method | First 5 | First 10 | First 20 |
|---|---|---|---|
| Meaning (the basis in Axiom) | 71 | **75** | 76 |
| Keywords alone | 48 | 58 | 64 |
| Both merged with equal weight | 63 | 68 | 72 |

[All methods compared](../decisions/0002-keyword-search.md)

## Follow-up questions
20 self-written conversations with 36 pieces of evidence. The first 10 results contain 31 of them with the raw follow-up question and all 36 with the rewritten one. Rewriting takes about one second. An earlier run found 35. [Report](../checks/2026-12-15-follow-up-questions.md)

## Real documents
- **Word numbering:** In three real contracts, all 92 list paragraphs match Microsoft Word. Nine more third-party files showed no differences after one fix. If a number cannot be determined reliably, Axiom shows "-". [Report](../checks/2026-12-15-word-numbering.md)
- **Sections:** Of the 22 sections in a 32-page collective agreement, 19 reach the model in full. Two are too long, and only the beginning of the last one was checked. [Report](../checks/2026-12-15-real-contracts.md)

## Limits
- **Exploratory:** few cases, mostly self-written, and only one run for the answer comparison.
- **Not independent:** the prompt and parser were improved on the development cases, and Qwen4 judges its own answers. The manual spot check is still to be done.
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

Raw data is in the `results/` folder of each experiment under `experiments/`. Options and counting rules: [benchmark design (German)](../architecture/measurement.md).
