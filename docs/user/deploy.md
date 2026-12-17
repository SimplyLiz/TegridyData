# Deployment

[← README](../../README.md)

TegridyData runs at https://tegridydata.lisawelsch.com on the Hetzner server `klippster`, as its own Docker Compose stack next to the other sites. Caddy from the `deploy` stack terminates TLS and forwards to the app in the network `deploy_default`.

| Path on the server | Content |
|---|---|
| `/opt/tegridydata` | Export of the deployed commit (no `.git`) |
| `/opt/tegridydata/deploy/.env` | `ANCS_MASTER_KEY`, mode 600, never in git |
| `/opt/server/sites/tegridydata.caddy` | Copy of `deploy/tegridydata.caddy` |
| Volume `tegridydata_data` | Database and original files (`/data`, the demo in `/data/demo`) |
| Volume `tegridydata_budget` | Claude and OpenAI spending (`~/.ancs`), so the limit survives restarts |

The image sets `ANCS_START=demo`, `ANCS_TRUST_PROXY=1` and `ANCS_RESTART_ON_SETTINGS=1`: a model change in `/admin` stops the server, and Docker starts it again with the new setting. The server has no Ollama, so search needs OpenAI embeddings: store the OpenAI key in `/admin`, release an amount for embeddings (`docker exec tegridydata-tegridydata-1 node scripts/claude-freigeben.ts embeddings 0.50`), then choose `text-embedding-3-small`. The demo is embedded again once, on the account of the first admin.

## Update

```sh
git archive hetzner | ssh klippster 'tar -x -C /opt/tegridydata'
ssh klippster 'cd /opt/tegridydata/deploy && docker compose -p tegridydata up -d --build'
```

## Accounts

Run the account commands inside the container, with `--demo`:

```sh
ssh klippster 'docker exec -i tegridydata-tegridydata-1 node scripts/konto.ts liste --demo'
```

Each account gets its own copy of the Novara notebook; see [Copies of a notebook](setup.md#copies-of-a-notebook).

## Backup

Stop the stack and archive the volume `tegridydata_data`. The master key is kept separately in Keymaster as `ANCS_PROD_MASTER_KEY`; without it the stored API keys cannot be read.
