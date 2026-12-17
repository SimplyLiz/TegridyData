# TegridyData für den Server: Web-Build in der ersten Stufe, nur Laufzeit-Abhängigkeiten in der zweiten.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm web:build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod && pnpm store prune
COPY src src
COPY scripts scripts
COPY demo/datenbank demo/datenbank
COPY --from=build /app/web/dist web/dist
# Benannte Volumes übernehmen Besitzer und Rechte dieser Ordner beim ersten Start.
RUN mkdir -p /data /home/node/.ancs && chown node:node /data /home/node/.ancs
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 ANCS_DATA_DIR=/data ANCS_START=demo \
    ANCS_TRUST_PROXY=1 ANCS_RESTART_ON_SETTINGS=1
USER node
EXPOSE 4173
CMD ["node", "src/server/main.ts"]
