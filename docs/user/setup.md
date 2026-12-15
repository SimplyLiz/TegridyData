# Setup

[← README](../../README.md)

Axiom always needs an embedding model. A language model is optional: without one, the app shows verbatim passages instead of written answers.

## Requirements
- Node 24 (see `.node-version`) and pnpm
- Ollama with `bge-m3`, or an OpenAI key for embeddings

The [quick start](../../README.md#quick-start) covers the basic installation. The steps below extend the same `.env` file. It is listed in `.gitignore` and must never be committed.

## Language model: local
Axiom uses the OpenAI-compatible endpoint `/v1/chat/completions`. It has been tested with Qwen4-35B-A3B.

```sh
EVERLAST_DEV_MODEL=qwen4-35b-a3b
LISAPC_URL=http://127.0.0.1:8080/v1
LISAPC_API_KEY=…
```

- The model name must match the name on your server.
- `LISAPC_API_KEY` must be set even if your server doesn't require a key. Any value will do in that case.
- `LISAPC_` is the name of our test machine.
- Axiom sends `chat_template_kwargs` to turn off long reasoning. Your server must accept or ignore this field.
- If the server uses its own certificate, Node needs the certificate file via `NODE_EXTRA_CA_CERTS`. Set this variable in the shell before starting Axiom.

## Language model: Claude
**Not connected yet.** You can already store an Anthropic key in the admin area, but answers do not come from Claude yet.

## Embeddings: OpenAI instead of Ollama
The OpenAI key does not go into `.env`. You enter it in the admin area, where it is stored encrypted.

1. Enable the admin area:
   ```sh
   printf 'EVERLAST_ADMIN_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env
   printf 'EVERLAST_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
   ```
2. Start the server, open `/admin` and enter the key.
3. Add `EVERLAST_EMBEDDINGS=text-embedding-3-small` to `.env` and restart.

The order matters: after the switch, Axiom embeds all sources again and needs the key to do so. Keep the master key separate from your backups. If you lose it, you have to enter the API keys again.

The OpenAI path is covered by tests, but we have not measured its search quality yet.

## All settings

| Variable | Default | Effect |
|---|---|---|
| `EVERLAST_PASSWORD_HASH` | required | Hash of the app password, created with `pnpm passwort` (at least 12 characters) |
| `EVERLAST_INSECURE_COOKIE` | off | `1` allows login without HTTPS, for local use only |
| `EVERLAST_TRUST_PROXY` | off | Set to `1` behind your own reverse proxy, otherwise all users share one login limit |
| `EVERLAST_DATA_DIR` | `data` | Folder for the database and original files |
| `HOST`, `PORT` | `127.0.0.1`, `4173` | Server address |
| `EVERLAST_EMBEDDINGS` | `bge-m3` | Also `text-embedding-3-small` or `text-embedding-3-large` |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama address |
| `EVERLAST_DEV_MODEL` | off | Name of the local language model. It writes the answers and extracts the claims for the contradiction check; without it, that check is off |
| `LISAPC_URL` | address of our test machine | OpenAI-compatible endpoint, including `/v1` |
| `LISAPC_API_KEY` | none | Required once `EVERLAST_DEV_MODEL` is set |
| `EVERLAST_ADMIN_PASSWORD_HASH` | off | Enables `/admin`: API keys, usage, costs |
| `EVERLAST_MASTER_KEY` | none | 32 bytes in Base64, encrypts the API keys |

## Where your data goes
- **bge-m3 and a local language model:** content stays on your own machines.
- **OpenAI embeddings:** document text and search queries are sent to OpenAI.
- **Claude, once connected:** questions, chat history and the passages used for the answer are sent to Anthropic.

## Running it on a server
There is no ready-made server package yet. If you run your own server:
- Put it behind a reverse proxy with HTTPS, set `EVERLAST_TRUST_PROXY=1` and leave out `EVERLAST_INSECURE_COOKIE`.
- Back up the whole data folder, ideally while the server is stopped. The database and the original files belong together.

## Troubleshooting

| Message or behaviour | Cause |
|---|---|
| `EVERLAST_PASSWORD_HASH fehlt` (missing) | The server was started without `--env-file=.env` |
| The login page comes back after logging in (depends on the browser) | `EVERLAST_INSECURE_COOKIE=1` is missing for local use without HTTPS |
| Import fails while indexing | Ollama is not running, `bge-m3` is missing, or the OpenAI key is missing |
| "Noch ist kein Sprachmodell angeschlossen" (no language model connected) | `EVERLAST_DEV_MODEL` is not set |
