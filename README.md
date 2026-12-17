# TegridyData

**Ask questions about your own documents and check every answer against the original.**

TegridyData is a notebook for company knowledge, similar in principle to NotebookLM: upload documents, ask questions, get answers with sources. Clicking a citation opens the original and highlights the quoted passage.

It also takes on a problem that ordinary document search handles badly: **company knowledge contradicts itself.** One decision says €54, a later one says €62, and neither says whether it replaces the other. TegridyData should not guess a price here. It should show the conflict, say what is missing to resolve it, and change its answer as soon as a document settles the question.

![TegridyData: sources on the left, the question with its citation in the middle, the original with the highlighted passage on the right](docs/user/images/app.png)

*A real run with benchmark documents from the fictional company Norvelt (`evals/documents/`), shown without a language model: TegridyData then displays verbatim passages. The interface is in German. The bundled demo uses a different fictional company, Novara.*

## Status

Prototype, as of 17 December 2026.

| Area | Status |
|---|---|
| Import of PDF, DOCX, Markdown and TXT, several versions per source | works |
| Search by meaning, keywords and section numbers | works |
| Citations that jump to the highlighted passage in the original | works |
| Notebooks, multiple chats, follow-up questions | works, follow-ups need a language model |
| Written answers with a local Qwen4 | works, for development |
| Embeddings, local (bge-m3) or via OpenAI | both built, only bge-m3 measured |
| Answers and contradiction check with Claude | connected, off by default, with cost limits. Against the real API only the second check on fixed pairs has been measured |
| Several users, each with their own notebooks | works |
| Conflicts, superseded statements and knowledge diff | work in the app, still report some false conflicts |
| Public demo | online at <https://tegridydata.lisawelsch.com>, login required. Full acceptance on the server is still open |

## What sets TegridyData apart

- **Citations are verified, not trusted.** Code looks up every quote in the original and tolerates only different whitespace and quotation marks. If it isn't there, it is not shown as a citation. This proves that the passage exists, not that it supports the statement.
- **An outage is not "nothing found".** If one of the search methods fails, the app says so.
- **Newer does not mean valid.** A date alone never supersedes anything. The model has to quote a passage that says more than the new value, or the user decides. Otherwise the conflict stays open.
- **No invented confidence scores.** The state of a statement is computed from evidence and user decisions.
- **Only documents are sources.** Model answers never become knowledge.

## How it works

```mermaid
flowchart LR
  D[Document] --> T[Text with positions] --> P[Passages] --> I[(Vectors and<br/>keywords)]
  F[Question] --> S[Search] --> M[Language model] --> Z[Quote check] --> A[Answer with citations]
  I --> S
  P --> W[Statements and<br/>conflicts]
  W --> M
```

Everything is written in TypeScript: React in the browser, a lean Node server, and SQLite as the only database. Read more in [How it works](docs/user/how-it-works.md) and [Architecture](docs/user/architecture.md).

## Built locally, ready for the cloud

We developed and measured TegridyData on our own hardware, with no API costs:

| Task | Local | Cloud |
|---|---|---|
| Answers | Qwen4-35B-A3B, 4-bit, on a Linux PC with an RTX 3070 (8 GB) and 32 GB RAM | Claude Sonnet 5.5 or Haiku 5.5 |
| Embeddings | bge-m3 via Ollama on a Mac (M4 Pro, 24 GB) | OpenAI `text-embedding-3` |

The language model and the embeddings each sit behind a small interface. Search, quote checking and the user interface stay the same when you switch. The design therefore supports both: running entirely on your own hardware, or using API keys. Benchmark results do not carry over and have to be measured again for each model.

## Results

**Interim figures from development**, 40 cases with three runs each, answered by the local Qwen4-35B-A3B. Not measured with Claude. We compare giving the model **all documents** with giving it only what **the app's search** finds.

| | All documents | App search |
|---|---|---|
| All expected facts stated | 103 of 108 | 106 of 108 |
| Expected evidence cited | 203 of 228 | 212 of 228 |
| Invalid quotes | 1 of 423 | 1 of 430 |
| Input tokens | 1,387,266 | 253,125 |
| Median answer time | 8.8 s | 4.8 s |
| False conflicts reported (judged by a language model) | 3 of 84 | 4 of 84 |

The search needs 18 % of the input tokens at about the same quality. A quality advantage is not shown. The prompt was developed on these same cases, and the judging model is not fully calibrated: it rejected 18 of 99 correct answers. Another 20 cases have not been used for any measurement. They are readable in the repository, so they are held out by rule, not by access. [Full report](docs/checks/2026-12-16-baseline-a-versus-b.md)

All results, including the bad ones: [Tests and benchmarks](docs/user/benchmarks.md). Interim results are in the [reports](docs/checks/).

## Quick start

You need Node 24, pnpm and [Ollama](https://ollama.com).

```sh
ollama pull bge-m3
pnpm install
pnpm web:build

touch .env && chmod 600 .env
printf 'ANCS_INSECURE_COOKIE=1\n' >> .env   # local use only, without HTTPS
pnpm konto anlegen <name> --admin          # asks for a password; add --demo for the demo database

node --env-file=.env src/server/main.ts
```

The server asks what to start with:

1. **Your own data**, empty on the first start
2. **The demo:** the notebook "Novara" with eleven documents, detected contradictions and a chat with 16 answered questions. It needs no language model to look around.

Then open <http://127.0.0.1:4173>. You will find more sample documents in `evals/documents/`. Without a language model, TegridyData shows verbatim passages. [Setup](docs/user/setup.md) explains how to add written answers and OpenAI embeddings.

## Documentation

| Page | Contents |
|---|---|
| [Setup](docs/user/setup.md) | Installation, models, all settings, operation |
| [Using TegridyData](docs/user/usage.md) | Sources, questions, citations, versions |
| [How it works](docs/user/how-it-works.md) | From document to cited answer |
| [Architecture](docs/user/architecture.md) | Modules, data storage, decisions, security |
| [Tests and benchmarks](docs/user/benchmarks.md) | What is tested, results, limits, how to reproduce |
| [Deployment](docs/user/deploy.md) | How the public demo runs on the server: Docker, update, backup |
| [Roadmap](docs/ROADMAP.md) | What exists, what comes next, open questions |
| [`experiments/`](experiments/) | Measurement scripts and raw results behind the reports. Not part of the app |
| [Development journal](docs/journal.md) | How the project developed, with decisions, wrong turns and interim results |
| [Novara acceptance suite](docs/user/novara.md) | The complete workflow on eleven documents, expected results, how we test |
| [Research question](docs/user/research.md) | What we want to study after the prototype |

All documentation is in English. Code comments, the user interface and the test documents are in German.

## What comes next

Fewer false conflicts, answers measured with Claude, acceptance on the public server. Details: [Roadmap](docs/ROADMAP.md).

After that, we are interested in a bigger question: **does well-structured knowledge narrow the gap between small and large language models?** TegridyData is a good test bed because the model and the way knowledge is prepared can be swapped independently. Hypothesis and study design: [Research question](docs/user/research.md).
