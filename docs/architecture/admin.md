# Admin-Bereich

Stand: 2026-12-15. Ergänzt `phase-1.md`. Typen: `src/shared/admin.ts`. Oberfläche unter `/admin`.

## Festlegungen
- **Eigenes Passwort** (`EVERLAST_ADMIN_PASSWORD_HASH`, Hash mit `pnpm passwort`). Das App-Passwort wird geteilt, es darf keine Schlüssel freigeben. Fehlt der Hash, ist der Bereich aus. Die Admin-Session liegt in einer eigenen Tabelle, gilt eine Stunde und setzt die normale Session voraus.
- **Schlüssel** liegen als AES-256-GCM in SQLite, die Zeilen-ID samt Anbieter geht als AAD ein. Der Hauptschlüssel `EVERLAST_MASTER_KEY` (32 Byte, Base64) steht nur in der Umgebung. Verloren heißt: Schlüssel neu eintragen.
- **Nicht lesbar, nicht änderbar:** Kein Endpunkt gibt den Klartext aus, nur die letzten vier Zeichen. Es gibt kein Ändern, ein Trigger verbietet UPDATE. Ersetzen heißt löschen und neu anlegen.
- **Tokens** zeichnen die Adapter auf (`UsageRecorder`), je Aufruf eine Zeile mit der Zahl des Anbieters, nie geschätzt. Scheitert das Aufzeichnen, läuft die Anfrage weiter und es steht im Log. Frage- und Dokumenttexte werden nicht gespeichert.
- **Kosten** fehlen bewusst: Heute läuft nur lokales bge-m3. Die Tokenarten sind getrennt gespeichert, Kosten lassen sich also nachträglich berechnen.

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
