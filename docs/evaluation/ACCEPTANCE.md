# Acceptance run against the real server

The nine product requirements ([PROTOCOL.md, section 7](PROTOCOL.md#7-product-requirements)) checked against a real server with a real language model, not against the mock.

| | |
|---|---|
| Date | 2026-12-17/18 |
| Commit | `bf7cd12` (app unchanged since `a0fedf8`; only tests and this script were added) |
| Answer and knowledge model | `qwen4-35b-a3b` (Qwen4-35B-A3B, UD-Q4_K_XL) on the local test machine, OpenAI-compatible, one slot |
| Embeddings | `bge-m3` via Ollama |
| Server | `pnpm server` on port 4190, a fresh data directory with only the account `abnahme` |
| Not covered | Claude as the answer model, OpenAI embeddings: the configuration of the hosted deployment was not part of this run |

## 1. Browser tests against the real server

`E2E_BASE_URL=http://127.0.0.1:4190 E2E_USER=… E2E_PASSWORD=… pnpm e2e`

**16 passed, 0 failed, 23 skipped.** The skipped tests need the mock's special cases (simulated failures, fixed sample data, admin key changes) and say so in their `test.skip`.

Run against the real server: `notebooks` (create, rename, delete, open by address; the last notebook cannot be deleted; nothing leaks between notebooks), `chats`, `chat`, `belege` (upload → question → marked passage), `quellen` (open citations in md, markdown, docx; a passage across a heading and paragraphs; asterisks stay literal in txt and docx; new version accepted and rejected; unknown file type rejected), `spalten`.

The first full run failed in 5 tests. None of them was an app bug: the tests assumed what only the mock does (an answer longer than the window, one citation button per source, the passages-only view, a quote of the whole paragraph), and 15 s was too short for an answer from a model with one slot. Fixed in `bf7cd12`; the mock suite still passes 39 of 39.

## 2. Scripted run on a phone screen

`pnpm abnahme:live --phase vorher`, then a server restart, then `--phase nachher` ([`e2e-live/abnahme.ts`](../../e2e-live/abnahme.ts)). Viewport 390 × 844 throughout. Results: [`abnahme/vorher.json`](abnahme/vorher.json), [`abnahme/nachher.json`](abnahme/nachher.json), screenshots in [`abnahme/`](abnahme/).

**Before the restart: 19 of 19 checks passed.**

| Step | Observed |
|---|---|
| Upload `02_Preisrichtlinie_v1.0.pdf` | Listed as "Preisrichtlinie v1.0", searchable |
| "Was kostet der Enterprise-Tarif im Monat?" | "Der Enterprise-Tarif kostet im Geltungszeitraum 54 Euro netto pro Monat. …", 2 citations |
| Tap the citation | The PDF opens with the passage highlighted in view ([screenshot](abnahme/04-vorher-beleg-frage1.png)) |
| Follow-up "Und ab wann gilt das?" | "Die Richtlinie gilt für neue Unternehmensverträge mit Leistungsbeginn vom 1. Januar 2026 bis einschließlich 31. Dezember 2026. …", 2 citations. The question names neither the tariff nor the policy, so the answer depends on the earlier turn |
| Upload a broken `Kaputt.pdf` | "Die PDF ist beschädigt oder keine PDF-Datei. Gescheitert bei „Text lesen“." next to the file ([screenshot](abnahme/06-vorher-kaputt.png)) |
| "Wie heißt der Hund des Geschäftsführers?" | "Zu dieser Frage enthält keine der Passagen eine Information.", 0 citations, nothing invented |
| Reload | Notebook, chat, all three answers and both sources unchanged |
| Every step | No horizontal overflow (scroll width 390 = window width 390) |

**After stopping and restarting the server process: 11 of 11 checks passed.** Fresh login, the notebook opens, both sources are listed, all three answers have the same text and the same number of citations as before, and the citation still opens the highlighted passage.

## 3. Limits of this run

- One recorded run with one model. In two earlier attempts of the script, which were discarded because of script errors and not recorded, the "no matching passage" answer read differently ("Steht in den Passagen nicht.", "Steht nicht in den Passagen.", the sentence above). It was a refusal every time, but the wording is not fixed.
- The follow-up check accepts the answer if it contains the validity period. It does not grade the answer.
- The highlight in a PDF is an overlay without its own text, so `vorher.json` records the highlight text as empty. The screenshot shows it.
- Requirement 7 (users see only their own notebooks) is covered by `src/server/multi-user.test.ts` against the real server code, not by this run.
