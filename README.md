# ANCS Demo

**Ask questions about your own documents and check every answer against the original.**

ANCS Demo is a notebook for company knowledge, similar in principle to NotebookLM: upload documents, ask questions, get answers with sources. Clicking a citation opens the original and highlights the quoted passage.

It also takes on a problem that ordinary document search handles badly: **company knowledge contradicts itself.** One decision says €54, a later one says €62, and neither says whether it replaces the other. ANCS Demo should not guess a price here. It should show the conflict, say what is missing to resolve it, and change its answer as soon as a document settles the question.

![ANCS Demo: sources on the left, the question with its citation in the middle, the original with the highlighted passage on the right](docs/user/images/app.png)

*A real run with test documents from the fictional company Norvelt, shown without a language model: ANCS Demo then displays verbatim passages. The interface is in German.*

## Status

Prototype in development, as of 16 December 2026.

| Area | Status |
|---|---|
| Import of PDF, DOCX, Markdown and TXT, several versions per source | works |
| Search by meaning, keywords and section numbers | works |
| Citations that jump to the highlighted passage in the original | works |
| Notebooks, multiple chats, follow-up questions | works, follow-ups need a language model |
| Written answers with a local Qwen4 | works, for development |
| Embeddings, local (bge-m3) or via OpenAI | both built, only bge-m3 measured |
| Answers with Claude | planned, not connected yet |
| Conflicts, superseded statements and knowledge diff | work in the app, still report some false conflicts |
| Public demo | planned |

## What sets ANCS Demo apart

- **Citations are verified, not trusted.** Code compares every quote with the original, character by character. If it doesn't match, it is not shown as a citation.
- **An outage is not "nothing found".** If one of the search methods fails, the app says so.
- **Newer does not mean valid.** A document supersedes another only if its text says so, or if the user decides it.
- **No invented confidence scores.** The state of a statement is computed from evidence and user decisions.
- **Only documents are sources.** Model answers never become knowledge.

## How it works

```mermaid
flowchart LR
  D[Document] --> T[Text with positions] --> P[Passages] --> I[(Vectors and<br/>keywords)]
  F[Question] --> S[Search] --> M[Language model] --> Z[Quote check] --> A[Answer with citations]
  I --> S
  P -. in progress .-> W[Statements and<br/>conflicts]
  W -. in progress .-> M
```

Everything is written in TypeScript: React in the browser, a lean Node server, and SQLite as the only database. Read more in [How it works](docs/user/how-it-works.md) and [Architecture](docs/user/architecture.md).

## Built locally, ready for the cloud

We developed and measured ANCS Demo on our own hardware, with no API costs:

| Task | Local | Planned for the prototype |
|---|---|---|
| Answers | Qwen4-35B-A3B, 4-bit, on a Linux PC with an RTX 3070 (8 GB) and 32 GB RAM | Claude Opus 5.5 |
| Embeddings | bge-m3 via Ollama on a Mac (M4 Pro, 24 GB) | OpenAI `text-embedding-3` |

The language model and the embeddings each sit behind a small interface. Search, quote checking and the user interface stay the same when you switch. The design therefore supports both: running entirely on your own hardware, or using API keys. Benchmark results do not carry over and have to be measured again for each model.

## Results

40 development cases. The final figures follow before the release. We compare giving the model **all documents** with giving it only what **the app's search** finds.

| | All documents | App search |
|---|---|---|
| All expected facts stated | TBD before release | TBD before release |
| Expected evidence cited | TBD before release | TBD before release |
| Invalid quotes | TBD before release | TBD before release |
| Input tokens | TBD before release | TBD before release |
| Median answer time | TBD before release | TBD before release |
| False conflicts reported | TBD before release | TBD before release |

The prompt was developed on these same cases, and results for one model do not apply to another. Another 20 cases stay sealed until the final evaluation.

All results, including the bad ones: [Tests and benchmarks](docs/user/benchmarks.md). Interim results are in the [reports](docs/checks/).

## Quick start

You need Node 24, pnpm and [Ollama](https://ollama.com).

```sh
ollama pull bge-m3
pnpm install
pnpm web:build

touch .env && chmod 600 .env
printf 'ANCS_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env   # asks for a password
printf 'ANCS_INSECURE_COOKIE=1\n' >> .env                              # local use only, without HTTPS

node --env-file=.env src/server/main.ts
```

The server asks what to start with:

1. **Your own data**, empty on the first start
2. **The demo:** the notebook "Novara" with eleven documents, detected contradictions and a chat with 16 answered questions. It needs no language model to look around.

Then open <http://127.0.0.1:4173>. You will find more sample documents in `evals/documents/`. Without a language model, ANCS Demo shows verbatim passages. [Setup](docs/user/setup.md) explains how to add written answers and OpenAI embeddings.

## Documentation

| Page | Contents |
|---|---|
| [Setup](docs/user/setup.md) | Installation, models, all settings, operation |
| [Using ANCS Demo](docs/user/usage.md) | Sources, questions, citations, versions |
| [How it works](docs/user/how-it-works.md) | From document to cited answer |
| [Architecture](docs/user/architecture.md) | Modules, data storage, decisions, security |
| [Tests and benchmarks](docs/user/benchmarks.md) | What is tested, results, limits, how to reproduce |
| [Roadmap](docs/ROADMAP.md) | What exists, what comes next, open questions |
| [Development journal](docs/journal.md) | How the project developed, with decisions, wrong turns and interim results |
| [Novara acceptance suite](docs/user/novara.md) | The complete workflow on eleven documents, expected results, how we test |
| [Research question](docs/user/research.md) | What we want to study after the prototype |

All documentation is in English. Code comments, the user interface and the test documents are in German.

## What comes next

Before submission: fewer false conflicts, Claude as the answer model, a public demo and the final evaluation. Details: [Roadmap](docs/ROADMAP.md).

After that, we are interested in a bigger question: **does well-structured knowledge narrow the gap between small and large language models?** ANCS Demo is a good test bed because the model and the way knowledge is prepared can be swapped independently. Hypothesis and study design: [Research question](docs/user/research.md).
