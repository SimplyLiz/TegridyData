# Admin area

As of 2026-12-15. Supplements `phase-1.md`. Types: `src/shared/admin.ts`. Interface at `/admin`.

## Design decisions
- **Separate password** (`EVERLAST_ADMIN_PASSWORD_HASH`, create the hash with `pnpm passwort`). The app password is shared, so it must not release keys. If the hash is missing, the area is off. The admin session lives in a table of its own, lasts one hour and is tied to the normal one: logging out of the normal session also ends it.
- **Keys** are stored as AES-256-GCM in SQLite, with the row ID and the provider going in as AAD. The master key `EVERLAST_MASTER_KEY` (32 bytes, Base64) exists only in the environment. If it is lost, the keys have to be entered again.
- **Not readable, not changeable:** No endpoint returns the plaintext, only the last four characters. There is no editing, a trigger forbids UPDATE. Replacing means deleting and creating anew.
- **Tokens** are recorded by the adapters (`UsageRecorder`), one row per call with the number reported by the provider, never estimated. If recording fails, the request carries on and the failure goes to the log. Question and document texts are not stored.
- **Costs** are computed by the server when displaying, from tokens and `src/admin/prices.ts`, in US dollars. Ollama runs locally and costs 0. A model without a price is "unknown" (`unbekannt`), never 0. After a price change, the new price also applies to past days. Sources: [Claude Opus 5.5](https://platform.claude.com/docs/en/models/opus-5-5/overview), OpenAI derived as in `docs/decisions/0001-embeddings.md`.
- **One user:** The usage applies to the whole installation, there are no accounts.

## Starting
All variables are optional. If one is set but invalid, the server does not start.

| Variable | Effect |
|---|---|
| `EVERLAST_ADMIN_PASSWORD_HASH` | turns `/admin` on. A new hash ends all admin sessions |
| `EVERLAST_MASTER_KEY` | encrypts the API keys. Without it, none can be stored |
| `EVERLAST_EMBEDDINGS` | `bge-m3` (default, via Ollama), `text-embedding-3-small` or `text-embedding-3-large`. OpenAI needs `EVERLAST_MASTER_KEY` and the key from `/admin`. A change re-embeds all sources on startup. So store the key beforehand, otherwise these imports fail and have to be repeated one by one |

Write these into `.env` once (it is in `.gitignore`), without any values appearing in the terminal:

```sh
touch .env && chmod 600 .env
printf '\nEVERLAST_ADMIN_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env
printf 'EVERLAST_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
node --env-file=.env src/server/main.ts
```

Keep the master key apart from backups of the data folder, otherwise it protects nothing.

## HTTP
Everything under `/api/admin`, only with a normal session. Without an admin session, 403, because 401 means "normal session expired" in the interface.

| Method and path | Input | Result |
|---|---|---|
| `GET /session` | | `AdminSessionView`, also without an admin session |
| `POST /login` | `{ password }` | `AdminSessionView`, 403 wrong or switched off, 429 |
| `POST /logout` | | `AdminSessionView` |
| `GET /keys` | | `ApiKeysView` |
| `POST /keys` | `{ provider, value }` | 201 `ApiKeysView`, 400, 409 if the provider already has one or the master key is missing |
| `DELETE /keys/:id` | | `ApiKeysView`, 404 |
| `POST /keys/:id/test` | | `KeyTestView`, 404, 409 if not readable, 429 |
| `GET /usage?days=7\|30\|90` | | `UsageView`, 400 |
