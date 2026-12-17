# Architecture

[← README](../../README.md)

One Node process, one SQLite file, one folder of originals. That is enough for a few users and a few thousand passages, and it stays easy to run.

## Modules

| Path | Responsibility |
|---|---|
| `web/` | React interface, knows only the contract in `src/shared/` |
| `src/server/` | HTTP, login, streamed answers, startup |
| `src/import/` | Import steps and queue |
| `src/extract/`, `src/passages/` | Reading files and splitting them into passages |
| `src/embeddings/`, `src/search/` | Vectors and search |
| `src/answer/`, `src/citations/` | Answer models, question flow, quote checking |
| `src/model/`, `src/claims/` | Structured model output; statements, their relations, conflicts and the knowledge diff |
| `src/admin/` | Encrypted API keys, usage, costs |
| `src/store/` | Database schema, migrations, SQL |
| `evals/`, `experiments/` | Test cases and benchmarks |

## Swapping models
- **`AnswerModel`** receives the question, chat history and passages, and returns text and quotes. There are three implementations: Claude, an OpenAI-compatible model and a mode that only shows passages. What has run against the real Claude API is listed in [Setup](setup.md#language-model-claude).
- **`Embedder`** turns text into vectors. Ollama and OpenAI are implemented.

Vectors are stored with the name of their model and never compared across models. Tests replace the models with fakes.

## Key decisions

| Decision | Reason |
|---|---|
| SQLite instead of a vector database | An exact in-process comparison is enough at this size |
| Our own text positions | Claude only gives page numbers for PDFs. Highlighting a passage requires character positions |
| Immutable document text | Old citations still point to the right place after a parser change |
| State is computed, not stored | When a source is unticked, the new state follows automatically |
| No LangChain | A few clearly defined model calls don't need a framework |
| No agent, no graph database | Not needed for this task |

Detailed reasoning: [embeddings](../decisions/0001-embeddings.md), [keyword search](../decisions/0002-keyword-search.md).

## Security
- **Accounts:** every notebook has one owner, and every request that names a notebook, source, version, text, chat or decision is checked against it. Someone else's ID gets the same 404 as one that does not exist
- **Login:** password stored as a scrypt hash, cookie with `HttpOnly`, `SameSite=Strict` and `Secure`, at most 5 failed attempts per address and 10 per account in 15 minutes
- **API keys:** encrypted with AES-256-GCM. The interface only shows the last four characters
- **Files:** type checked by content, size limited, PDF and DOCX read in a separate process with a memory limit
- **Instructions hidden in documents:** the model has no tools, and its output is never executed as HTML. This doesn't prevent false statements, so such attacks are part of the test cases

**API costs:** nothing is sent without a released amount per use, and a fixed limit applies to the installation and to each account ([details](setup.md#language-model-claude)). There is no daily or monthly limit, and the usage view in `/admin` shows the whole installation, not single accounts.

## For developers
The technical contracts, including HTTP routes, are in [`docs/architecture/`](../architecture/). The full plan is in [`docs/plans/`](../plans/2026-12-15-plan.md).
