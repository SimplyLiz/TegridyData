# Einrichtung

[← README](../../README.md)

Axiom braucht immer ein Embedding-Modell. Ein Sprachmodell ist freiwillig: Ohne zeigt die App wörtliche Fundstellen statt formulierter Antworten.

## Voraussetzungen
- Node 24 (steht in `.node-version`) und pnpm
- Ollama mit `bge-m3`, oder ein OpenAI-Schlüssel für die Embeddings

Die Grundinstallation steht im [Schnellstart](../../README.md#schnellstart). Die folgenden Schritte ergänzen dieselbe `.env`. Sie ist in `.gitignore` eingetragen und gehört nie ins Repository.

## Sprachmodell: lokal
Axiom spricht die OpenAI-kompatible Schnittstelle `/v1/chat/completions`. Getestet ist Qwen4-35B-A3B.

```sh
EVERLAST_DEV_MODEL=qwen4-35b-a3b
LISAPC_URL=http://127.0.0.1:8080/v1
LISAPC_API_KEY=…
```

- Der Modellname muss dem Namen auf deinem Server entsprechen.
- `LISAPC_API_KEY` muss gesetzt sein, auch wenn dein Server keinen Schlüssel verlangt. Dann genügt ein beliebiger Wert.
- `LISAPC_` ist der Name unseres Testrechners.
- Axiom schickt `chat_template_kwargs` mit, um lange Denkschritte abzuschalten. Der Server muss das Feld annehmen oder ignorieren.
- Nutzt der Server ein eigenes Zertifikat, braucht Node die Zertifikatsdatei über `NODE_EXTRA_CA_CERTS`. Diese Variable muss vor dem Start in der Shell gesetzt sein.

## Sprachmodell: Claude
**Noch nicht angebunden.** Ein Anthropic-Schlüssel lässt sich im Admin-Bereich schon speichern, Antworten kommen aber noch nicht von Claude.

## Embeddings: OpenAI statt Ollama
Der OpenAI-Schlüssel steht nicht in der `.env`. Er wird im Admin-Bereich eingetragen und verschlüsselt gespeichert.

1. Admin-Bereich einschalten:
   ```sh
   printf 'EVERLAST_ADMIN_PASSWORD_HASH=%s\n' "$(pnpm --silent passwort)" >> .env
   printf 'EVERLAST_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" >> .env
   ```
2. Server starten, `/admin` öffnen und den Schlüssel eintragen.
3. `EVERLAST_EMBEDDINGS=text-embedding-3-small` in die `.env` schreiben und neu starten.

Die Reihenfolge ist wichtig: Beim Wechsel bettet Axiom alle Quellen neu ein und braucht dafür den Schlüssel. Bewahre den Hauptschlüssel getrennt von Sicherungen auf. Geht er verloren, müssen die API-Schlüssel neu eingetragen werden.

Der OpenAI-Weg ist mit Tests abgesichert, seine Suchqualität haben wir noch nicht gemessen.

## Alle Einstellungen

| Variable | Standard | Wirkung |
|---|---|---|
| `EVERLAST_PASSWORD_HASH` | Pflicht | Hash des App-Passworts, erzeugt mit `pnpm passwort` (mindestens 12 Zeichen) |
| `EVERLAST_INSECURE_COOKIE` | aus | `1` erlaubt die Anmeldung ohne HTTPS, nur für lokale Nutzung |
| `EVERLAST_TRUST_PROXY` | aus | `1` hinter einem eigenen Reverse Proxy, sonst teilen sich alle das Login-Limit |
| `EVERLAST_DATA_DIR` | `data` | Ordner für Datenbank und Originaldateien |
| `HOST`, `PORT` | `127.0.0.1`, `4173` | Adresse des Servers |
| `EVERLAST_EMBEDDINGS` | `bge-m3` | auch `text-embedding-3-small` oder `text-embedding-3-large` |
| `OLLAMA_URL` | `http://localhost:11434` | Adresse von Ollama |
| `EVERLAST_DEV_MODEL` | aus | Name des lokalen Sprachmodells |
| `LISAPC_URL` | Adresse unseres Testrechners | OpenAI-kompatible Schnittstelle, mit `/v1` |
| `LISAPC_API_KEY` | keiner | Pflicht, sobald `EVERLAST_DEV_MODEL` gesetzt ist |
| `EVERLAST_ADMIN_PASSWORD_HASH` | aus | schaltet `/admin` ein: API-Schlüssel, Verbrauch, Kosten |
| `EVERLAST_MASTER_KEY` | keiner | 32 Byte in Base64, verschlüsselt die API-Schlüssel |

## Welche Daten wohin gehen
- **bge-m3 und lokales Sprachmodell:** Inhalte bleiben auf den eigenen Rechnern.
- **OpenAI-Embeddings:** Dokumenttexte und Suchfragen gehen an OpenAI.
- **Claude, sobald angebunden:** Fragen, Gesprächsverlauf und die Textstellen für die Antwort gehen an Anthropic.

## Betrieb
Ein fertiges Server-Paket gibt es noch nicht. Für einen eigenen Server gilt:
- HTTPS über einen Reverse Proxy, `EVERLAST_TRUST_PROXY=1` setzen und `EVERLAST_INSECURE_COOKIE` weglassen
- den ganzen Datenordner sichern, am einfachsten bei gestopptem Server. Datenbank und Originale gehören zusammen.

## Wenn etwas nicht klappt

| Meldung oder Verhalten | Ursache |
|---|---|
| `EVERLAST_PASSWORD_HASH fehlt` | Server ohne `--env-file=.env` gestartet |
| Nach der Anmeldung erscheint je nach Browser wieder der Login | lokal ohne HTTPS fehlt `EVERLAST_INSECURE_COOKIE=1` |
| Import scheitert beim Indexieren | Ollama läuft nicht, `bge-m3` fehlt, oder bei OpenAI fehlt der Schlüssel |
| „Noch ist kein Sprachmodell angeschlossen“ | `EVERLAST_DEV_MODEL` ist nicht gesetzt |
