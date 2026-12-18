# Setup

[← README](../../README.md)

TegridyData always needs an embedding model. A language model is optional: without one, the app shows verbatim passages instead of written answers.

## Requirements
- Node 24 (see `.node-version`) and pnpm
- Ollama with `bge-m3`, or an OpenAI key for embeddings

The [quick start](../../README.md#quick-start) covers the basic installation. The steps below extend the same `.env` file. It is listed in `.gitignore` and must never be committed.

## Language model: local
TegridyData uses the OpenAI-compatible endpoint `/v1/chat/completions`. It has been tested with Qwen4-35B-A3B.

```sh
ANCS_DEV_MODEL=qwen4-35b-a3b
LISAPC_URL=http://127.0.0.1:8080/v1
LISAPC_API_KEY=…
```

- The model name must match the name on your server.
- `LISAPC_API_KEY` must be set even if your server doesn't require a key. Any value will do in that case.
- TegridyData sends `chat_template_kwargs` to turn off long reasoning. Your server must accept or ignore this field.
- If the server uses its own certificate, Node needs the certificate file via `NODE_EXTRA_CA_CERTS`. Set this variable in the shell before starting TegridyData.

## Language model: Claude
**Tried against the real API only for the contradiction check on fixed test pairs.** Evaluating a whole document and answering questions with Claude have so far only been tested against a simulated API. Claude is off until you switch it on.

1. Set `ANCS_MASTER_KEY` as described below for OpenAI, open the admin area and enter the Anthropic key there.
2. Choose the models under "Modelle" in `/admin` (see [Choosing models in /admin](#choosing-models-in-admin)), or add to `.env` and restart:
   ```
   ANCS_KNOWLEDGE_MODEL=claude-sonnet-5-5
   ANCS_ANSWER_MODEL=claude-sonnet-5-5
   ```

3. Release an amount in dollars for each use, otherwise nothing is sent: `pnpm claude:freigeben antworten 0.30` and `pnpm claude:freigeben wissen 1.00`. A check with Sonnet reserves up to about $0.40 before it is sent and costs about $0.02, so a much smaller release refuses every call.

**Which model for the contradiction check?** Use Sonnet. On 10 known harmless pairs it reported no false conflict, and it lost none of 18 real ones. Haiku and the local Qwen model are cheaper. On the same pairs, Haiku often reported that one statement replaces another although the two answer different questions, and it settled a conflict that is still open. With the current prompt, Qwen made this mistake on 1 of 17 harmless pairs. With these two, check every "löst ab" (replaces) against the original text. The test was small: [details](../checks/2026-12-16-second-check-causes.md).

With Claude, the contradiction check does not start by itself. Each document shows "Noch nicht ausgewertet" (not evaluated yet) until you start it with "Wiederholen" (retry).

A fixed limit of $15 applies to everything together and $5 to each account, also across restarts. When it is reached, no more requests are sent. `pnpm claude:kosten` shows what has been used. Details: [Claude connection](../architecture/claude.md).

## Embeddings: OpenAI instead of Ollama
The OpenAI key does not go into `.env`. You enter it in the admin area, where it is stored encrypted.

1. Create the key that encrypts the API keys:
   ```sh
   printf 'ANCS_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
   ```
2. Start the server, log in with an admin account, open `/admin` and enter the key.
3. Choose `text-embedding-3-small` under "Modelle" in `/admin`, or add `ANCS_EMBEDDINGS=text-embedding-3-small` to `.env`, and restart.
4. Release an amount, otherwise imports and search refuse to call OpenAI: `pnpm claude:freigeben embeddings 0.50`. Embedding the Novara documents costs well under one cent with `text-embedding-3-small`; the amount mainly caps what uploads by other accounts can cost. Each account also counts against its own $5 limit.

The order matters: after the switch, TegridyData embeds all sources again and needs the key to do so. Keep the master key separate from your backups. If you lose it, you have to enter the API keys again.

The OpenAI path is covered by tests, but we have not measured its search quality yet.

## Choosing models in /admin
The section "Modelle" in `/admin` chooses three things: the model for the answers, the model for the knowledge layer and contradiction check, and the embeddings for the search. The choice is stored in the database and applies from the next start of the server.

- **Order:** a choice made in `/admin` wins over the environment variable (`ANCS_ANSWER_MODEL`, `ANCS_KNOWLEDGE_MODEL`, `ANCS_EMBEDDINGS`), which wins over the default. Each field shows where its value comes from.
- **Options:** answers and knowledge layer: `off` or one of the Claude models; embeddings: `bge-m3`, `text-embedding-3-small`, `text-embedding-3-large`. `off` chosen in `/admin` means no language model at all, also not `ANCS_DEV_MODEL`; that one only fills in where neither `/admin` nor the environment chooses anything.
- **Keys first:** Claude can only be chosen once an Anthropic key is stored (or `ANTHROPIC_API_KEY` is set), OpenAI embeddings only with `ANCS_MASTER_KEY` and a stored OpenAI key.
- **Restart:** with `ANCS_RESTART_ON_SETTINGS=1`, the server ends itself cleanly (exit code 0) after saving a change, and your process supervisor starts it again (Docker `restart: unless-stopped`, systemd `Restart=always`). Without it, the page says that a restart is needed.
- **Changing embeddings** re-embeds all sources of all accounts after the restart. That takes a while, and with OpenAI it costs money.
- If a stored value cannot be used at startup (unknown, or OpenAI embeddings without `ANCS_MASTER_KEY`), the server logs it and uses the environment variable or the default instead of refusing to start.

## Accounts
There is no self-registration: only the operator creates accounts and hands out the invitations. Each account sees only its own notebooks. Accounts live in the database, so your own data and the demo each have their own; add `--demo` for the demo. The commands also work while the server is running.

| Command | Effect |
|---|---|
| `pnpm konto anlegen <name>` | Creates an account. `--admin` gives access to `/admin`: API keys, usage, costs. `--kopie <notebook>` gives it its own copy of that notebook instead of an empty one |
| `pnpm konto kopie <name> <notebook>` | Gives an existing account one more copy of a notebook |
| `pnpm konto passwort <name>` | Sets a new password and ends all sessions of the account |
| `pnpm konto liste` | Shows accounts and their notebooks, and notebooks without an owner |

Passwords need at least 12 characters. `--kurz` lifts that, for local use only.

The first admin account takes over all notebooks without an owner: the demo, or data from the time before accounts. Until then nobody sees them. Every other account starts with an empty notebook called "Mein Notebook", unless it gets a copy.

### Copies of a notebook
A copy is independent: sources, chats, answers, claims, contradictions and decisions are copied with new IDs, including the embeddings, so it is searchable right away and nothing is embedded or extracted again. Whatever one account then uploads, asks, decides or deletes stays in its own notebook. The original files are shared on disk; a file is only removed when no notebook uses it anymore.

`<notebook>` is the name or the ID. Once copies exist, several notebooks share the name, so add `--von <account>` to say whose notebook to copy; `pnpm konto liste` shows the owners. Copy a notebook while none of its documents is still being imported or checked: those steps only continue in the copy after the next server start.

To give three accounts the demo, each with its own copy, on a fresh demo folder:

```sh
pnpm konto anlegen lisa --admin --demo                     # takes over the demo notebook "Novara"
pnpm konto anlegen guest --demo --kopie Novara --von lisa
pnpm konto anlegen demo --demo --kopie Novara --von lisa
```

The first account keeps the original, the others get copies. Leave out `--demo` to do the same in your own data.

## All settings

| Variable | Default | Effect |
|---|---|---|
| `ANCS_INSECURE_COOKIE` | off | `1` allows login without HTTPS, for local use only |
| `ANCS_TRUST_PROXY` | off | Set to `1` behind your own reverse proxy, otherwise all users share one login limit |
| `ANCS_DATA_DIR` | `data` | Folder for the database and original files |
| `ANCS_START` | asks in a terminal, otherwise `eigene` | `eigene` starts with your own data, `demo` with the bundled demo |
| `HOST`, `PORT` | `127.0.0.1`, `4173` | Server address |
| `ANCS_EMBEDDINGS` | `bge-m3` | Also `text-embedding-3-small` or `text-embedding-3-large`. A choice in `/admin` takes precedence |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama address |
| `ANCS_DEV_MODEL` | off | Name of the local language model. It writes the answers and extracts the claims for the contradiction check; without it, that check is off |
| `ANCS_KNOWLEDGE_MODEL` | off | `claude-sonnet-5-5` (recommended) or `claude-haiku-5-5` for the contradiction check. Takes precedence over `ANCS_DEV_MODEL`. A choice in `/admin` takes precedence over this variable |
| `ANCS_ANSWER_MODEL` | off | The same models, for the answers. Takes precedence over `ANCS_DEV_MODEL`. A choice in `/admin` takes precedence over this variable |
| `ANCS_RESTART_ON_SETTINGS` | off | `1`: after a model choice is saved in `/admin`, the server exits with code 0 so the supervisor restarts it |
| `ANTHROPIC_API_KEY` | none | Used for Claude if no key is stored in the admin area |
| `ANCS_CLAUDE_RUN` | start time | Name of the run in the list of `pnpm claude:kosten` |
| `LISAPC_URL` | address of the local test machine, so always set it | OpenAI-compatible endpoint, including `/v1` |
| `LISAPC_API_KEY` | none | Required once `ANCS_DEV_MODEL` is set |
| `ANCS_MASTER_KEY` | none | 32 bytes in Base64, encrypts the API keys |
| `ANCS_OPERATOR_NAME` | none | Name of the operator, shown on the public imprint (`/impressum`) and privacy policy (`/datenschutz`) |
| `ANCS_OPERATOR_ADDRESS` | none | Postal address of the operator. Write it on one line and separate lines with `\n` |
| `ANCS_OPERATOR_EMAIL` | none | Contact email, also the address for data subject requests |
| `ANCS_HOSTER` | none | Free text: name and address of the hosting provider (processor) |

The four `ANCS_OPERATOR_*` / `ANCS_HOSTER` values are all required together. If one is missing, both legal pages say that the operator has entered nothing, and a server listening on a non-loopback address logs a warning at start naming the missing variables. The values are served unauthenticated at `/api/legal`, together with the active data flow, and nothing else.

## Own data or demo
When started in a terminal, the server asks whether to use your own data or the demo. To skip the question, pass `--eigene` (own data) or `--demo`, or set `ANCS_START`. Without a terminal, for example as a service, it uses your own data unless told otherwise.

- The two never mix. Your own data is in `ANCS_DATA_DIR`, the demo in its subfolder `demo`, copied from `demo/datenbank` on the first demo start.
- Changes you make in the demo are kept. To reset it, stop the server and delete `data/demo`.
- API keys from the admin area are stored per database, so keys entered for your own data are not available in the demo.
- Documents, citations, contradictions and the existing chat work without a language model. New questions need the embedding model, and written answers need a language model.
- If `ANCS_EMBEDDINGS` is not `bge-m3`, the demo documents are embedded again. With `ANCS_DEV_MODEL` set to another model than the one used for the demo (`qwen4-35b-a3b`), the claims are extracted again, which takes a while.

The demo comes from a [Novara run](novara.md) with a local model on 16 December 2026. Its answers and claims are unedited, flaws included: one of the 16 answers is marked as incomplete. The verdicts on its 9 stored relations were redone on 17 December with the current second check: with all documents selected, the demo shows no open conflict, but 2 of the 4 settled conflicts it lists are not real ones ([report](../checks/2026-12-17-night-run.md)). Maintainers rebuild it with `pnpm demo:datenbank <data folder of a run>`.

## Where your data goes
- **bge-m3 and a local language model:** content stays on your own machines.
- **OpenAI embeddings:** document text and search queries are sent to OpenAI.
- **Claude for answers:** questions, chat history and the passages used for the answer are sent to Anthropic.
- **Claude for the contradiction check:** the full text of a document is sent to Anthropic once you start its check with "Wiederholen" (retry).

The app shows the matching notice below the source list. It follows from the configured models.

## Running it on a server
The repository contains a `Dockerfile` and `deploy/compose.yml`. [Deployment](deploy.md) describes the setup step by step. In short:
- Put it behind a reverse proxy with HTTPS, set `ANCS_TRUST_PROXY=1` and leave out `ANCS_INSECURE_COOKIE`.
- Back up the whole data folder, ideally while the server is stopped. The database and the original files belong together.

## Troubleshooting

| Message or behaviour | Cause |
|---|---|
| "Noch kein Konto" (no account yet) in the log | Create one with `pnpm konto anlegen`, with `--demo` if the server runs the demo |
| The login page comes back after logging in (depends on the browser) | `ANCS_INSECURE_COOKIE=1` is missing for local use without HTTPS |
| Import fails while indexing | Ollama is not running, `bge-m3` is missing, or the OpenAI key is missing |
| "Noch ist kein Sprachmodell angeschlossen" (no language model connected) | No answer model chosen in `/admin`, and neither `ANCS_ANSWER_MODEL` nor `ANCS_DEV_MODEL` is set |
| `Einstellung … übergangen` in the log | A model stored in `/admin` cannot be used; the environment variable or default applies. Choose again in `/admin` |
