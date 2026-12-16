#!/bin/sh
# Server für den App-Test. Aufruf über einen Lease:
#   keymaster exec --lease NAME --reason "…" -- sh experiments/app-test/server.sh
# Braucht in ANCS_DATA_DIR einen Ordner, in dem nur das Konto liegt: pnpm konto anlegen <Name>.
set -eu
cd "$(dirname "$0")/../.."
: "${ANCS_DATA_DIR:?fehlt}" "${ANTHROPIC_BASE_URL:?nur über einen Lease}"
unset ANCS_DEV_MODEL ANCS_ANSWER_MODEL
export ANCS_KNOWLEDGE_MODEL=claude-sonnet-5-5 ANCS_CLAUDE_RUN="${ANCS_CLAUDE_RUN:-app-test-03-04-08}"
export ANCS_INSECURE_COOKIE=1 PORT="${PORT:-4188}"
exec node --import ./experiments/app-test/lease.ts src/server/main.ts --eigene
