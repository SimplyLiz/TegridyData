# Claude connection

As of 2026-12-17. The second check has run against the real API on fixed pairs. **Extraction, comparison and answers have only run against a simulated API**, a whole document with Claude is [prepared, not run](../checks/2026-12-16-app-test-03-04-08.md).

## Switching it on
Claude costs money and is off by default. Each side is switched on separately, in `/admin` or by environment variable; a choice in `/admin` wins ([admin.md](admin.md#design-decisions)):

| Variable | Values | Effect |
|---|---|---|
| `ANCS_KNOWLEDGE_MODEL` | `claude-haiku-5-5`, `claude-sonnet-5-5` | Extraction, comparison, second check |
| `ANCS_ANSWER_MODEL` | the same | Answers and rewriting of follow-up questions |
| `ANCS_CLAUDE_RUN` | any text | Name of the run in the cost list. Default: `server` plus the start time |

Intended: Sonnet for both. Haiku makes too many false replacements in the second check, see [causes and last test](../checks/2026-12-16-second-check-causes.md). One variable sets the model for extraction, comparison and second check together. Where a variable is missing, `ANCS_DEV_MODEL` still applies; without that, the app shows passages and extracts nothing. Embeddings are chosen separately (bge-m3 locally or OpenAI, [admin.md](admin.md#starting)).

The key comes from the admin area (`/admin`). If none is stored there, `ANTHROPIC_API_KEY` from the environment is used, for example injected from a secret store.

## Safeguards against a cost explosion
**Where the money goes.** A question never sends all documents: only the passages the search finds (10, plus a few keyword hits and, for questions about a section number, that section), known conflicts and at most 10 earlier turns. The expensive part is the knowledge layer. It reads every passage once and then compares every statement with up to 10 candidates, about 95 % of the input tokens in Novara run 3. That is a one-time cost per document, but it used to start by itself.

1. **Nothing is released by default.** Switching Claude on is not enough. Each use case needs its own amount: `antworten` (answers), `wissen` (knowledge layer), `gegenpruefung` (pair script), `embeddings` (OpenAI embeddings for imports and search). Without it, nothing is sent. OpenAI embeddings run through the same budget: before each batch they reserve one token per UTF-8 byte, the most a text can have, and settle with the tokens OpenAI reports. They count against the account limit and the $15 like Claude calls.
   ```sh
   pnpm claude:freigeben wissen 0.10    # replaces what is left of the previous release
   pnpm claude:freigeben wissen 0       # takes it back
   ```
   Only the operator decides this. No script or server calls it.
2. **Each document is started by hand.** With Claude as the knowledge model, an uploaded document becomes searchable as usual, but is not extracted. It shows "Noch nicht ausgewertet, denn das kostet Geld", and "Wiederholen" starts exactly this document. New versions work the same way.
3. **A restart starts nothing.** Interrupted runs wait for a click. If the model or a prompt changes, finished documents keep their old results instead of being extracted again. To renew one, delete the source and upload it again.
4. **$15 in total**, see "Cost limit".

The app does not estimate the price of a document before the start. For orientation: with Qwen's token counts, a Novara document of about 70,000 tokens in and 6,000 out costs about $0.01 with Haiku and $0.20 with Sonnet. That was calculated without thinking, which adds about $0.01 per second check.

A local model (`ANCS_DEV_MODEL`) costs nothing and still extracts by itself.

## Path of a call
`src/model/claude.ts` is the only place that talks to the API. Both adapters use it:

- `src/model/claude-structured.ts`: `StructuredModel` for extraction and comparison
- `src/answer/claude.ts`: `AnswerModel`. Prompt and quote tags are the same as for the development model, because the answer prompt is frozen. Anthropic's own citations are not used.

Order: read the key, reserve the worst case, send, count. All calls are streamed, also the structured ones, so there is only one way of counting.

- **Thinking is off, except in the second check with Sonnet.** A request with `think: true` gets adaptive thinking, effort `high` and one line asking the model to think first. Only `checkPair` sets it. Of the Claude models only Sonnet follows it, because only Sonnet was measured. The local Qwen model thinks in the second check too. Thinking counts towards `max_tokens` (8,000); the longest measured output had 1,747. Otherwise Haiku takes `disabled`, and Sonnet rejects that and takes `between_tools`. No `temperature` is sent, the models reject it.
- **Structured output:** the API does not accept length limits in the schema. The SDK moves them into the description, zod still checks every reply. A reply in the wrong form gets one correction round, as with the development model. The API does not guarantee upper and lower case of fixed values, so only that is corrected beforehand.
- **End of a reply:** `refusal` becomes `abgelehnt`, `max_tokens` and a full context window become `abgeschnitten`. Neither is repeated.
- **No model fallback** after a refusal, although the API offers one. The fallback would be billed at the price of another model that the reservation does not know.
- **Address is fixed** to `api.anthropic.com`. `ANTHROPIC_BASE_URL` is ignored, otherwise it could redirect key and documents.
- **Prompt cache:** instructions are cached from the second call with the same instructions and schema. Writing costs a quarter more than normal input, so a single call would lose money. The second check has its own schema for every pair (it names both statements), so it never uses the cache. Whether the instructions are long enough for the cache has not been measured.

## Cost limit
`LIMIT_USD = 15` in `src/admin/budget.ts`, three accounts at `ACCOUNT_LIMIT_USD` each. It covers everything together: server, scripts, all data folders, all restarts. The count is in `~/.ancs/claude-budget.db`, deliberately outside the data folder, because an empty app would otherwise start at zero. There is no variable to raise it; that takes a change in the code. Deleting the file resets the count.

**Per account:** `ACCOUNT_LIMIT_USD = 5` in the same file, in total and not per month, on top of the limits above. Answers and document evaluation count for the owner of the notebook (`src/admin/account.ts`). On the server, a call without an account is refused. Scripts work for nobody and only have the total limit. Calls from before this limit belong to no account.

**Document length:** `MAX_TEXT_CHARS = 100,000` in `src/import/queue.ts`, checked after reading and before anything is embedded or evaluated. The file size says little about the cost: a 20 MB text file would otherwise pass.

1. Before a call, the worst case is reserved: every byte of the request as one token at the most expensive input price, plus 2,000 tokens for what the API adds, plus `max_tokens`, times three because the SDK may retry twice.
2. If that does not fit into the release of the use case or into the total, or the model has no price, nothing is sent. The knowledge view and the answer then say that not enough money is released.
3. After the call, the real cost replaces the reservation. Attempts rejected with an HTTP error count 0. Attempts without any reply count in full, because it is unknown whether they are billed. If a stream breaks off, the output counts up to `max_tokens`.
4. If the process dies during a call, the reservation stays.

So the count is never too low as long as the prices are right, and the limit can stop calls that would have fitted. Calculated, not measured: one second check reserves about $0.02 with Haiku and $0.36 with Sonnet, an answer from Sonnet about $0.10 to $0.25. So Sonnet calls are refused well before the limit is used up.

Two counts exist on purpose: `usage_event` feeds the cost view in `/admin` with the tokens the API reported, per installation. The budget file is the brake and also contains assumed costs. After broken calls, the budget shows more.

```sh
pnpm claude:kosten                 # sum per run, releases, and total
pnpm claude:kosten --lauf NAME     # every call of one run
```

Prices and their source: [admin.md](admin.md).

## Comparing models on the second check
`pnpm versuch:gegenpruefung` runs only the second check of the pair comparison, on 29 fixed pairs: the 9 conflict relations from Novara run 3 (from `~/.cache/everlast/data3`) and the 20 labelled relations from `evals/cases`. All 29 were matched to extracted statements. Without `--echt` it only prints the pairs and the size of the input (379,594 characters per model).

```sh
pnpm claude:freigeben gegenpruefung 0.10
pnpm versuch:gegenpruefung --echt --modell claude-haiku-5-5              # costs money
pnpm versuch:gegenpruefung --echt --modell claude-sonnet-5-5 --nur lauf3
```

It needs `ANTHROPIC_API_KEY` and a release for `gegenpruefung`. One check with Sonnet reserves about $0.36, so the Sonnet run needs a release of about $0.50 although it costs far less. Each row stores the result before and after the two rules against false conflicts, so their effect is visible separately. Based on Qwen's numbers (about 3,300 tokens in, 220 out per check), all 29 pairs with Haiku cost about $0.01 and the 9 pairs with Sonnet about $0.08. Claude counts tokens differently.

## Not checked yet
- Whether the real API accepts the schemas for extraction and comparison. The one for the second check works (more than 150 calls). `src/claims/claude-schemas.test.ts` checks all of them against the documented limits.
- Whether the tracked numbers match the Console. They match the secret store's count, except for one interrupted call that the app deliberately counts at the maximum.
- How many tokens Claude counts for our texts. The estimates are based on Qwen tokens.
- Whether the cache takes effect, how long a call takes, how often the rate limit is hit.
