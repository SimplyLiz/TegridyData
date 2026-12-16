# Tests and benchmarks

[← README](../../README.md)

Tests check whether the code works correctly. Benchmarks check how good search and answers are. Figures marked "TBD before release" are filled in once the final measurements are done. All others are from 15 December 2026.

## Automated tests

| Type | Scope | Covers |
|---|---|---|
| Unit, property and integration | TBD before release | Extraction, quote positions including umlauts and emoji, search, import, login, knowledge states |
| Browser (Playwright, Chromium) | TBD before release | Upload, questions, jumping to citations, notebooks, chats, admin area |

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
40 development cases. The final figures follow before the release.

| Metric | All documents | App search | Judged by |
|---|---|---|---|
| All expected facts stated | TBD before release | TBD before release | Code |
| Evidence in the context | TBD before release | TBD before release | Code |
| Evidence cited | TBD before release | TBD before release | Code |
| Invalid quotes | TBD before release | TBD before release | Code |
| Input tokens | TBD before release | TBD before release | Code |
| Median time | TBD before release | TBD before release | Code |
| Answer correct | TBD before release | TBD before release | Language model |
| Conflicts detected | TBD before release | TBD before release | Language model |
| False conflicts | TBD before release | TBD before release | Language model |

An interim run, including what went wrong and why we made the judge stricter: [report of 15 December 2026](../checks/2026-12-15-a-versus-b.md)

## Search
bge-m3, 132 passages, 76 expected pieces of evidence. The table shows how many appear among the first results.

| Method | First 5 | First 10 | First 20 |
|---|---|---|---|
| Meaning (the basis in ANCS Demo) | 71 | **75** | 76 |
| Keywords alone | 48 | 58 | 64 |
| Both merged with equal weight | 63 | 68 | 72 |

[All methods compared](../decisions/0002-keyword-search.md)

## Follow-up questions
20 self-written conversations with 36 pieces of evidence. The first 10 results contain 31 of them with the raw follow-up question and all 36 with the rewritten one. Rewriting takes about one second. An earlier run found 35. [Report](../checks/2026-12-15-follow-up-questions.md)

## Real documents
- **Word numbering:** In three real contracts, all 92 list paragraphs match Microsoft Word. Nine more third-party files showed no differences after one fix. If a number cannot be determined reliably, ANCS Demo shows "-". [Report](../checks/2026-12-15-word-numbering.md)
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
