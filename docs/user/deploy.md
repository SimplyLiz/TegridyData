# Deployment

[← README](../../README.md)

The public demo runs at https://tegridydata.lisawelsch.com. This page describes how to run the same setup on your own server: one Docker Compose stack for the app, behind a reverse proxy that terminates TLS.

## What you need

- A server with Docker and Docker Compose, about 1 GB of RAM for the app (`mem_limit` in `deploy/compose.yml`)
- A reverse proxy with TLS. `deploy/tegridydata.caddy` is an example for Caddy: it forwards to the app on port 4173 and allows uploads up to 25 MB (the app itself accepts 20 MB)
- An OpenAI API key for embeddings, because no embedding model runs in the image ([decision](../decisions/0001-embeddings.md)), and optionally an Anthropic key for Claude

## Files and volumes

| Item | Content |
|---|---|
| `deploy/compose.yml` | The stack. It expects an external Docker network that the reverse proxy shares (`deploy_default` in the file, adjust it to yours) |
| `deploy/.env` | `ANCS_MASTER_KEY`, mode 600, never in git. Keep a copy in a secret store: without it the API keys stored in `/admin` cannot be read |
| Volume `data` | Database and original files (`/data`, the demo in `/data/demo`) |
| Volume `budget` | Claude and OpenAI spending (`~/.ancs` in the container), so the cost limit survives restarts and new deployments |

The image sets `ANCS_START=demo`, `ANCS_TRUST_PROXY=1` and `ANCS_RESTART_ON_SETTINGS=1`: a model change in `/admin` stops the server, and Docker starts it again with the new setting.

## First start

1. Copy the repository to the server (a `git archive` export is enough) and create `deploy/.env` with the master key.
2. Start the stack from the `deploy` folder: `docker compose -p tegridydata up -d --build`
3. Point the reverse proxy at the service `tegridydata` on port 4173.
4. Create the first admin account (see below) and log in.
5. Search needs OpenAI embeddings: store the OpenAI key in `/admin`, release an amount for embeddings (`docker compose -p tegridydata exec tegridydata node scripts/claude-freigeben.ts embeddings 0.50`), then choose `text-embedding-3-small`. The demo is embedded again once, on the account of the first admin.

## Accounts

There is no self-registration. The operator creates every account and hands out the invitations. Run the account commands inside the container, with `--demo`:

```sh
docker compose -p tegridydata exec tegridydata node scripts/konto.ts liste --demo
```

All account commands are listed in [setup.md](setup.md#accounts). Each account gets its own copy of the Novara notebook; see [Copies of a notebook](setup.md#copies-of-a-notebook).

## Update

Copy the new state of the repository over the old one, then rebuild:

```sh
docker compose -p tegridydata up -d --build
```

The volumes stay, so data and the cost count are kept.

## Backup

Stop the stack and archive the volume `data`. Keep the master key separately; without it the stored API keys cannot be read.
