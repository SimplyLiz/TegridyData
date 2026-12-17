# TegridyData

**Ask questions about your own documents and check every answer against the original.**

TegridyData is a notebook for company documents, similar in principle to NotebookLM: upload documents, ask questions, get answers with citations. Clicking a citation opens the original with the quoted passage highlighted.

It also handles a problem that plain document search ignores: **company knowledge contradicts itself.** One decision says €54, a later one says €62, and neither says whether it replaces the other. TegridyData does not pick a price. It shows the conflict, says what is missing to settle it, and changes its answer once a document or the user settles it.

**Live demo:** <https://tegridydata.lisawelsch.com>. Accounts are by invitation only; each account gets its own copy of the demo notebook "Novara".

![TegridyData: sources on the left, the question with its citation in the middle, the original with the highlighted passage on the right](docs/user/images/app.png)

*Benchmark documents of the fictional company Norvelt (`evals/documents/`), shown without a language model, so the app displays verbatim passages. The interface is in German.*

## Features

- **Sources:** PDF, DOCX, Markdown and TXT, several versions per source. New documents that resemble an existing one are offered as a new version.
- **Search:** by meaning, plus keywords and section numbers ("What does § 7 say?").
- **Answers with checked citations:** every quote is looked up in the original before it is shown.
- **Notebooks and chats:** several notebooks per account, several chats per notebook, follow-up questions.
- **Knowledge layer:** statements extracted from the sources, conflicts between them (open, to be clarified, settled by a passage, decided by the user), superseded statements, and a diff of what changed in substance between versions.
- **Accounts:** each account sees only its own notebooks. No self-registration: the admin creates accounts and hands out invitations.
- **Admin area (`/admin`):** API keys (stored encrypted), choice of models for answers, knowledge layer and embeddings, usage and costs.
- **Cost limits:** paid calls need a released amount per use, and hard limits apply: $5 per account in total, $15 for the whole installation.

## What sets it apart

- **Citations are verified, not trusted.** Code looks up every quote in the original and tolerates only differences in whitespace and quotation marks. This proves that the passage exists, not that it supports the statement.
- **An outage is not "nothing found".** If a search method fails, the app says so.
- **Newer does not mean valid.** A date alone never supersedes anything. The model has to quote a passage that says so, or the user decides. Otherwise the conflict stays open.
- **No invented confidence scores.** The state of a statement is computed from evidence and user decisions.
- **Only documents are sources.** Model answers never become knowledge.

## Status

Prototype, feature-complete for the release, as of 17 December 2026.

| Area | Status |
|---|---|
| Import, search, citations, versions | works |
| Notebooks, chats, follow-up questions | works; follow-ups and written answers need a language model |
| Accounts, admin area, cost limits | works |
| Knowledge layer: conflicts, supersession, knowledge diff | works, still reports some false conflicts |
| Written answers and knowledge layer with a local model (Qwen4-35B-A3B) | works, measured |
| Claude for answers and knowledge layer | built, off by default. Against the real API only the contradiction check on fixed pairs has been measured |
| Embeddings: bge-m3 (local) or OpenAI `text-embedding-3` | both built; only bge-m3 measured |
| Public demo with Docker | online |

What works, what was measured and what does not work yet: [Status and limitations](docs/status.md).

## How it works

```mermaid
flowchart LR
  D[Document] --> T[Text with positions] --> P[Passages] --> I[(Vectors and<br/>keywords)]
  F[Question] --> S[Search] --> M[Language model] --> Z[Quote check] --> A[Answer with citations]
  I --> S
  P --> W[Statements and<br/>conflicts]
  W --> M
```

TypeScript throughout: React in the browser, a small Node server, SQLite as the only database. The language model and the embeddings each sit behind a small interface, so the app runs fully on your own hardware or with API keys:

| Task | Local | Cloud |
|---|---|---|
| Answers, knowledge layer | Qwen4-35B-A3B, 4-bit, via any OpenAI-compatible endpoint (developed on an RTX 3070 with 8 GB and 32 GB RAM) | Claude Sonnet 5.5 or Haiku 5.5 |
| Embeddings | bge-m3 via Ollama | OpenAI `text-embedding-3-small` or `-large` |

With Claude as the knowledge model, documents are never evaluated automatically: each document waits until the user starts it with "Wiederholen" (retry), so only the user triggers spending.

Details: [How it works](docs/user/how-it-works.md), [Architecture](docs/user/architecture.md).

## Results

Measured with the local Qwen model only, on 40 self-written development cases; nothing measured with Claude yet. Giving the model only what the app's search finds needs 18 % of the input tokens of giving it all documents, at about the same quality. A first, unblinded look at answers with the knowledge layer added found 5 better, 2 slightly worse, the rest equal. Both are small, exploratory results.

All figures, including the bad ones, and how to reproduce them: [Tests and benchmarks](docs/user/benchmarks.md).

## Quick start

You need Node 24, pnpm and [Ollama](https://ollama.com). This starts the bundled demo locally, without a language model.

```sh
ollama pull bge-m3
pnpm install
pnpm web:build

touch .env && chmod 600 .env
printf 'ANCS_INSECURE_COOKIE=1\n' >> .env       # local use without HTTPS only
pnpm konto anlegen <name> --admin --demo        # asks for a password, at least 12 characters

node --env-file=.env src/server/main.ts --demo
```

Open <http://127.0.0.1:4173> and log in. The demo notebook "Novara" has eleven documents, detected conflicts and a chat with answered questions; browsing it needs no language model, new questions need Ollama.

For your own data, leave out `--demo` in both commands and start with `--eigene`; without either flag the server asks in the terminal. Sample documents are in `evals/documents/`. Written answers, Claude, OpenAI embeddings, more accounts and all settings: [Setup](docs/user/setup.md). Running it on a server with Docker: [Deployment](docs/user/deploy.md).

### Development

| Command | Purpose |
|---|---|
| `pnpm check` | Type check, lint and unit tests |
| `pnpm e2e` | Browser tests (Playwright, Chromium) |
| `pnpm web:dev` | Frontend with hot reload on port 5183, forwards `/api` to the server on 4173 |

## Documentation

| Page | Contents |
|---|---|
| [Setup](docs/user/setup.md) | Installation, models, accounts, all settings, troubleshooting |
| [Using TegridyData](docs/user/usage.md) | Sources, questions, citations, versions, conflicts |
| [How it works](docs/user/how-it-works.md) | From document to cited answer, conflicts and changes |
| [Architecture](docs/user/architecture.md) | Modules, decisions, security |
| [Tests and benchmarks](docs/user/benchmarks.md) | What is tested, results, limits, how to reproduce |
| [Deployment](docs/user/deploy.md) | Docker, reverse proxy, update, backup |
| [Novara acceptance suite](docs/user/novara.md) | The full workflow on eleven documents and its recorded runs |
| [Status and limitations](docs/status.md) | What works, what was measured, known gaps |
| [Design](docs/design.md) | The original design, written before the first line of code |
| [Future work](docs/future-work.md) | Open research questions beyond the prototype |
| [Development process](docs/development-process.md) | How the project was built with AI agents, and who decided what |
| [Research question](docs/user/research.md) | What we want to study after the prototype |
| [Development journal](docs/journal.md) | Decisions, wrong turns and interim results along the way |
| [`docs/architecture/`](docs/architecture/), [`docs/checks/`](docs/checks/) | Technical contracts and individual measurement reports |

All documentation is in English. Code comments, the user interface and the test documents are in German.
