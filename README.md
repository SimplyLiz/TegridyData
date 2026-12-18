# TegridyData

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE)
[![Commercial use: ask first](https://img.shields.io/badge/commercial%20use-ask%20first-orange)](#license)
[![Live demo](https://img.shields.io/badge/demo-live-brightgreen)](https://tegridydata.lisawelsch.com)
![Node.js 24 or newer](https://img.shields.io/badge/node-%E2%89%A524-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![pnpm 10](https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white)

**A notebook for company documents that answers with verified citations and shows where the documents contradict each other, instead of picking one side.**

**Live demo:** <https://tegridydata.lisawelsch.com>. Accounts are by invitation only. Each account gets its own copy of the demo notebook "Novara". To run it on your own machine, see [Run the demo locally](#run-the-demo-locally) (about five minutes).

![The tour below in 35 seconds: a citation opens the highlighted passage, the €54 vs €62 conflict is settled by document 08, unticking 08 reopens it](docs/user/images/tour.gif)

*The local demo without a language model, recorded with `pnpm tour:gif`. The interface is in German.*

## Three-minute tour

Open the notebook "Novara": eleven documents of a fictional software company, with a chat that has already been answered.

1. **Citations.** In the chat, click a citation number next to an answer. The original opens with the quoted passage highlighted. Every quote was checked against the original before it was shown.
2. **Contradictions.** Board resolution BR-041 sets the Enterprise price at €54, BR-042 sets it at €62, and neither says that it replaces the other. Click **Konflikte** at the top right: under **Geklärt** (settled), the clarification "Verbindliche Klarstellung" (document 08) decides it in favour of €62, and **Ansehen** shows the passage that does so. The second settled entry is a false conflict the model flagged as unclear; it was discarded as a user decision before the demo was packaged, and the reason is shown with it.
3. **Take the evidence away.** Untick "Verbindliche Klarstellung" in the source list. The conflict is open again right away, because a later date alone never decides anything.
4. **Restraint.** Read the answers to "Wie hoch ist das Budget für eine Expansion nach Japan?" and "Wurde ein Premium-Tarif für 89 € beschlossen?". No document contains a Japan budget, and the premium tariff was rejected. Neither answer invents a figure or a decision.
5. **Follow-up questions** ("Und ab wann gilt das?") work as soon as a language model is connected. Browsing the demo works without one.

## The nine requirements

| # | Requirement | Status |
|---|---|---|
| 1 | Create, rename, delete notebooks | Met |
| 2 | Upload PDFs and process them | Met (also DOCX, Markdown, TXT) |
| 3 | Answers with citations | Met, every quote is checked against the original |
| 4 | Jump from the citation to the passage | Met. Open: the same quote appearing twice in one document |
| 5 | Follow-up questions in the same thread | Met |
| 6 | Everything still there after a reload | Met, also after a server restart |
| 7 | Login, each user sees only their own notebooks | Met |
| 8 | Understandable errors | Met |
| 9 | Usable on a phone | Met, checked at 390 × 844 |

Checked against a real server with a local language model on 17/18 December 2026: [acceptance run](docs/evaluation/ACCEPTANCE.md), evidence per requirement in [the evaluation protocol](docs/evaluation/PROTOCOL.md#7-product-requirements).

## What it is

TegridyData works like NotebookLM: you upload documents, ask questions and get answers with citations. Clicking a citation opens the original with the quoted passage highlighted.

It also handles a problem that plain document search ignores: **company knowledge contradicts itself.** One decision says €54, a later one says €62, and neither says whether it replaces the other. TegridyData does not pick a price. It shows the conflict, says what is missing to settle it, and changes its answer once a document or the user settles it.

![TegridyData: sources on the left, the question with its citation in the middle, the original with the highlighted passage on the right](docs/user/images/app.png)

*Benchmark documents of the fictional company Norvelt (`evals/documents/`), shown without a language model, so the app displays verbatim passages.*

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

With Claude as the knowledge model, every evaluation costs API credit, so the app does not evaluate new documents on its own. Each document is marked as not yet evaluated, and the user starts its evaluation with the "Erschließen wiederholen" button.

Details: [How it works](docs/user/how-it-works.md), [Architecture](docs/user/architecture.md).

## Results

Measured with the local Qwen model only, on 40 self-written development cases; no end-to-end answer benchmark with Claude yet (only the contradiction check, see above). Giving the model only what the app's search finds needs 18 % of the input tokens of giving it all documents, at about the same quality. A first, unblinded look at answers with the knowledge layer added found 5 better, 2 slightly worse, the rest equal. Both are small, exploratory results.

All figures, including the bad ones, and how to reproduce them: [Tests and benchmarks](docs/user/benchmarks.md).

## Run the demo locally

You need Node 24, pnpm and [Ollama](https://ollama.com). This starts the bundled demo without a language model. Copy the block as it is:

```sh
ollama pull bge-m3
pnpm install
pnpm web:build

touch .env && chmod 600 .env
printf 'ANCS_INSECURE_COOKIE=1\n' >> .env    # local use without HTTPS only
pnpm konto anlegen demo --admin --demo       # asks for a password, at least 12 characters

node --env-file=.env src/server/main.ts --demo
```

Open <http://127.0.0.1:4173> and log in as `demo`. Then follow the [three-minute tour](#three-minute-tour). Browsing the demo needs no language model; new questions need Ollama.

> **Both commands need `--demo`.** The demo has its own database. An account created without `--demo` lands in the database for your own data and does not exist when the server starts with the demo, so the login fails.

### Your own data

Leave out `--demo` in both commands and start the server with `--eigene`; without either flag the server asks in the terminal. Sample documents are in `evals/documents/`. Written answers, Claude, OpenAI embeddings, more accounts and all settings: [Setup](docs/user/setup.md). Running it on a server with Docker: [Deployment](docs/user/deploy.md).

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

## License

Copyright © 2026 Lisa Welsch. TegridyData is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE).

- **Noncommercial use is free.** You may read, run, change and share the code for any noncommercial purpose, under the terms of the license.
- **Evaluating my application is allowed.** In addition to the license, anyone assessing this repository as part of a hiring process may read, run and test it for that purpose, also inside a for-profit company.
- **Commercial use is not allowed without my written agreement.** If you want to use TegridyData or parts of it commercially, write to <lisa.welsch1985@gmail.com> first and we will sort out the terms.

Required Notice: Copyright © 2026 Lisa Welsch (<https://tegridydata.lisawelsch.com>)
