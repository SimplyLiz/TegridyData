# Phase 1: Structure

As of 2026-12-17. Supplements section 4 of the [plan](../plans/2026-12-15-plan.md) with what the code fixes. Later additions: [phase-2.md](phase-2.md), [phase-3.md](phase-3.md), [admin.md](admin.md), [claude.md](claude.md).

## Modules
| Path | Responsibility |
|---|---|
| `src/shared/api.ts` | Contract between server and interface, types only |
| `src/extract/` | Bytes → text, pages, rectangles. One `Extractor` per file type |
| `src/passages/`, `src/embeddings/`, `src/citations/` | from phase 0 |
| `src/store/` | SQLite: schema, migrations, all SQL statements |
| `src/import/` | Import steps and queue |
| `src/search/` | exact vector search |
| `src/answer/` | `AnswerModel`, flow of a question, quote checking |
| `src/server/` | HTTP, login, SSE, startup |
| `web/` | React interface, knows only `src/shared/api.ts` of the server |
| `e2e/` | Playwright |

## Design decisions
- **SQLite via `node:sqlite`.** No native dependency, FTS5 including trigram is built in. WAL, foreign keys on.
- **Node runs TypeScript directly.** Only the interface is built (`web/dist`), the server serves it.
- **Positions are UTF-16 units everywhere**, half-open, relative to `document_text.text`. Whether the Claude API counts the same way is for experiment 1 to settle. A conversion then belongs in the Claude adapter and nowhere else.
- **Answers without a language model:** If none is configured, the model `fundstellen` runs. It outputs the best passages verbatim with a quote and formulates nothing. The interface marks this.
- **Embeddings:** bge-m3 via Ollama by default, OpenAI as an option ([admin.md](admin.md), [decision 0001](../decisions/0001-embeddings.md)). A vector is only valid together with its model name, the search never compares across models.
- **Selection:** A new version is selected in one transaction after step 4, and the previous one of the same source is unselected. Whoever selects by hand afterwards may select several versions.
- **PDF and DOCX files are read in a process of their own** (`src/extract/isolated.ts`), one at a time, limited to 60 s and 448 MB in total. A thread was not enough: its limit ignores buffers, and a full heap took the server down. An import that three server starts did not survive is given up.
- **Passages:** a heading always starts a new one, paragraphs are combined up to 800 characters. A longer paragraph or table stays whole up to 2400 characters and is split beyond that (`src/passages/split.ts`).
- **Revision** increases with every change to sources or selection.

## HTTP
Everything under `/api`, except login and session only with a valid cookie. Errors are `ApiError`. IDs that belong to another account give the same 404 as unknown ones.

| Method and path | Input | Result |
|---|---|---|
| `GET /session` | | `SessionView` |
| `POST /login` | `{ name, password }` | 200 `SessionView`, 401, 429 |
| `POST /logout` | | `SessionView` |
| `GET /notebooks` | | `NotebookView[]` of the account, at least one |
| `GET /notebooks/:id` | | `NotebookView`, polled during an import |
| `POST /notebooks/:id/sources` | multipart `file`, optional `sourceId` for a new version | 202 `NotebookView`, 409 for identical content, 413, 415 |
| `POST /versions/:id/retry` | | 202 `NotebookView` |
| `PATCH /versions/:id` | `{ selected }` | `NotebookView` |
| `DELETE /sources/:id` | | `NotebookView` |
| `GET /versions/:id/original` | | original file |
| `GET /texts/:id` | | `DocumentTextView` |
| `GET /chats/:id/answers` | | `AnswerView[]`, oldest first. Until phase 2 under `/notebooks/:id/answers` |
| `POST /chats/:id/questions` | `{ question }` | SSE of `AnswerStreamEvent`. Until phase 2 under `/notebooks/:id/questions` |

## Known gaps
- Vertical text in a PDF: the proportional highlight computes horizontally. PDF text cannot be selected with the mouse.
- Multi-line table cells can get mixed line by line in the extraction.
- The browser tests run in Chromium only. Safari has been used by hand, Firefox not. The hidden password entry in the terminal is untested.
- Behind a reverse proxy set `ANCS_TRUST_PROXY=1`, otherwise everyone shares the per-address login limit. The limit also counts per account.
