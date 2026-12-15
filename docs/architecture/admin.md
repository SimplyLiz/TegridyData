# Admin-Bereich

Stand: 2026-12-15. Ergänzt `phase-1.md`. Typen: `src/shared/admin.ts`. Oberfläche unter `/admin`.

## Festlegungen
- **Eigenes Passwort** (`EVERLAST_ADMIN_PASSWORD_HASH`, Hash mit `pnpm passwort`). Das App-Passwort wird geteilt, es darf keine Schlüssel freigeben. Fehlt der Hash, ist der Bereich aus. Die Admin-Session liegt in einer eigenen Tabelle, gilt eine Stunde und hängt an der normalen: Deren Abmelden beendet auch sie.
- **Schlüssel** liegen als AES-256-GCM in SQLite, die Zeilen-ID samt Anbieter geht als AAD ein. Der Hauptschlüssel `EVERLAST_MASTER_KEY` (32 Byte, Base64) steht nur in der Umgebung. Verloren heißt: Schlüssel neu eintragen.
- **Nicht lesbar, nicht änderbar:** Kein Endpunkt gibt den Klartext aus, nur die letzten vier Zeichen. Es gibt kein Ändern, ein Trigger verbietet UPDATE. Ersetzen heißt löschen und neu anlegen.
- **Tokens** zeichnen die Adapter auf (`UsageRecorder`), je Aufruf eine Zeile mit der Zahl des Anbieters, nie geschätzt. Scheitert das Aufzeichnen, läuft die Anfrage weiter und es steht im Log. Frage- und Dokumenttexte werden nicht gespeichert.
- **Kosten** rechnet der Server beim Anzeigen aus Tokens und `src/admin/prices.ts`, in US-Dollar. Ollama läuft lokal und kostet 0. Ein Modell ohne Preis heißt „unbekannt“, nie 0. Nach einer Preisänderung gilt der neue Preis auch für alte Tage. Quellen: [Claude Opus 5.5](https://platform.claude.com/docs/en/models/opus-5-5/overview), OpenAI abgeleitet wie in `docs/decisions/0001-embeddings.md`.
- **Ein Nutzer:** Der Verbrauch gilt für die ganze Installation, es gibt keine Konten.

## Starten
Alle Variablen sind freiwillig. Ist eine gesetzt, aber ungültig, startet der Server nicht.

| Variable | Wirkung |
|---|---|
| `EVERLAST_ADMIN_PASSWORD_HASH` | schaltet `/admin` ein. Ein neuer Hash beendet alle Admin-Sessions |
| `EVERLAST_MASTER_KEY` | verschlüsselt die API-Schlüssel. Fehlt er, lassen sich keine speichern |
| `EVERLAST_EMBEDDINGS` | `bge-m3` (Standard, über Ollama), `text-embedding-3-small` oder `text-embedding-3-large`. OpenAI braucht `EVERLAST_MASTER_KEY` und den Schlüssel aus `/admin`. Ein Wechsel bettet beim Start alle Quellen neu ein. Den Schlüssel deshalb vorher hinterlegen, sonst scheitern diese Importe und müssen einzeln wiederholt werden |

Einmalig in die `.env` schreiben (steht in `.gitignore`), ohne dass Werte im Terminal erscheinen:

```sh
touch .env && chmod 600 .env
printf '\nEVERLAST_ADMIN_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env
printf 'EVERLAST_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
node --env-file=.env src/server/main.ts
```

Den Hauptschlüssel getrennt von Sicherungen des Datenordners aufbewahren, sonst schützt er nicht.

## HTTP
Alles unter `/api/admin`, nur mit normaler Session. Ohne Admin-Session 403, denn 401 heißt in der Oberfläche „normale Session abgelaufen“.

| Methode und Pfad | Eingabe | Ergebnis |
|---|---|---|
| `GET /session` | | `AdminSessionView`, auch ohne Admin-Session |
| `POST /login` | `{ password }` | `AdminSessionView`, 403 falsch oder abgeschaltet, 429 |
| `POST /logout` | | `AdminSessionView` |
| `GET /keys` | | `ApiKeysView` |
| `POST /keys` | `{ provider, value }` | 201 `ApiKeysView`, 400, 409 wenn es für den Anbieter schon einen gibt oder der Hauptschlüssel fehlt |
| `DELETE /keys/:id` | | `ApiKeysView`, 404 |
| `POST /keys/:id/test` | | `KeyTestView`, 404, 409 wenn nicht lesbar, 429 |
| `GET /usage?days=7\|30\|90` | | `UsageView`, 400 |
