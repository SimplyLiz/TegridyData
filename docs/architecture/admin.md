# Admin area

As of 2026-12-17. Supplements `phase-1.md`. Types: `src/shared/admin.ts`. Interface at `/admin`.

## Design decisions
- **Admin accounts only** (`pnpm konto anlegen <name> --admin`). The area asks for the password of the account once more, so a session left open does not release keys. The admin session lives in a table of its own, lasts one hour and is tied to the normal one: logging out of the normal session also ends it.
- **Keys** are stored as AES-256-GCM in SQLite, with the row ID and the provider going in as AAD. The master key `ANCS_MASTER_KEY` (32 bytes, Base64) exists only in the environment. If it is lost, the keys have to be entered again.
- **Not readable, not changeable:** No endpoint returns the plaintext, only the last four characters. There is no editing, a trigger forbids UPDATE. Replacing means deleting and creating anew.
- **Tokens** are recorded by the adapters (`UsageRecorder`), one row per HTTP call with the number reported by the provider, never estimated. If recording fails, the request carries on and the failure goes to the log. Question and document texts are not stored. Purposes: `import`, `suche`, `antwort`, and for the knowledge layer `erschliessen` (extracting claims) and `abgleichen` (comparing claims). `knowledge_run` keeps its own per-run sum and is not read by the cost view, so nothing is counted twice. Knowledge-layer calls made before the migration that added the two purposes are missing from the cost view.
- **Costs** are computed by the server when displaying, from tokens and `src/admin/prices.ts`, in US dollars. Ollama and the local test machine run on own hardware and cost 0. A model without a price is "unknown" (`unbekannt`), never 0. After a price change, the new price also applies to past days. Claude Haiku 5.5 has two tiers: a request whose prompt (input + cache read + cache write) is over 100,000 tokens is billed entirely, output included, at the higher price; exactly 100,000 is still the lower one. The tier is decided per request: `usageBetween` splits the sums by that criterion in SQL and each part is priced in its own tier, while the view still shows one row per provider, model and purpose. The threshold is `LONG_PROMPT_TOKENS` in `src/admin/prices.ts`. Prices for Claude Opus, Sonnet and Haiku 5.5 (cache write at the 5-minute price) read on 2026-12-16 from [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing); Opus also [here](https://platform.claude.com/docs/en/models/opus-5-5/overview); OpenAI derived as in `docs/decisions/0001-embeddings.md`.
- **Shared usage:** The usage applies to the whole installation, not per account.
- **Model choice** (`src/admin/models.ts`): answer model, knowledge model and embeddings live in the table `setting` (keys `answer_model`, `knowledge_model`, `embeddings`). `main.ts` resolves each once at startup: database, else environment variable, else default (`off`, `off`, `bge-m3`). Changes are applied by restarting, not by swapping objects at runtime: `Answers`, `KnowledgeQueue`, `ImportQueue` and the data-flow notice are built once from the result, and a changed embedding model re-embeds through `ImportQueue.resume()`. An invalid environment variable stops the start as before; an invalid stored value is logged and skipped, so a supervised server cannot end up in a restart loop. `ANCS_DEV_MODEL` only fills a slot whose source is the default. Saving checks keys first: Claude needs a readable Anthropic key or `ANTHROPIC_API_KEY`, OpenAI embeddings need `ANCS_MASTER_KEY` and a readable OpenAI key. With `ANCS_RESTART_ON_SETTINGS=1` a save that changes the effective values ends the process 200 ms after the response, via the normal shutdown, exit code 0.

## Starting
All variables are optional. If one is set but invalid, the server does not start.

| Variable | Effect |
|---|---|
| `ANCS_MASTER_KEY` | encrypts the API keys. Without it, none can be stored |
| `ANCS_RESTART_ON_SETTINGS` | `1`: the server exits after a saved model change, for a supervisor to restart it |
| `ANCS_EMBEDDINGS` | overridden by a choice in `/admin`. `bge-m3` (default, via Ollama), `text-embedding-3-small` or `text-embedding-3-large`. OpenAI needs `ANCS_MASTER_KEY`, the key from `/admin` and a release for `embeddings` ([claude.md](claude.md#safeguards-against-a-cost-explosion)). A change re-embeds all sources on startup. So store the key beforehand, otherwise these imports fail and have to be repeated one by one |

Write these into `.env` once (it is in `.gitignore`), without any values appearing in the terminal:

```sh
touch .env && chmod 600 .env
printf 'ANCS_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
node --env-file=.env src/server/main.ts
```

Keep the master key apart from backups of the data folder, otherwise it protects nothing.

## HTTP
Everything under `/api/admin`, only with a normal session. Without an admin session, 403, because 401 means "normal session expired" in the interface.

| Method and path | Input | Result |
|---|---|---|
| `GET /session` | | `AdminSessionView`, also without an admin session |
| `POST /login` | `{ password }` | `AdminSessionView`, 403 wrong or not an admin account, 429 |
| `POST /logout` | | `AdminSessionView` |
| `GET /keys` | | `ApiKeysView` |
| `POST /keys` | `{ provider, value }` | 201 `ApiKeysView`, 400, 409 if the provider already has one or the master key is missing |
| `DELETE /keys/:id` | | `ApiKeysView`, 404 |
| `POST /keys/:id/test` | | `KeyTestView`, 404, 409 if not readable, 429 |
| `GET /usage?days=7\|30\|90` | | `UsageView`, 400 |
| `GET /models` | | `ModelsView`: per setting the value for the next start, its source (`db`, `env`, `default`), the running value and the options; `restartPending`, `restartsItself`, `devModel` |
| `PUT /models` | `{ answerModel?, knowledgeModel?, embeddings? }`, each a value or `null` (back to environment or default) | `ModelsSavedView` with `restarting`, 400 unknown value or field, 409 key or master key missing |
