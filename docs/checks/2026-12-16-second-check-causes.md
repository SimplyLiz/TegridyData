# Second check: causes of the false conflicts, and one last test

> **Later:** the app now uses definition V2 instead of V1 (`caf0b85`), and the local model thinks in the second check too. Measured with Qwen in the [night run](2026-12-17-night-run.md), not with Claude.

As of 2026-12-16 · branch `evaluation` · causes read from existing raw data and code, then one last test with Sonnet · adopted in the app afterwards · builds on the [diagnosis](2026-12-16-second-check-diagnosis.md)

**Result.** Extraction and source text are fine in all 9 pairs. The error is in the second check: it lets "document B replaces document A" count as "these two statements answer the same question". Our own instruction for `sameAttribute` says so. The rule that should stop this depends on `sameAttribute`, so it never fires.

**The last test passed.** Sonnet 5.5 with thinking and the narrower definition (V1) reports 0 of 10 harmless pairs as a conflict, without thinking it was 3. None of 18 real conflicts was lost. With Sonnet V2 was not needed; it was adopted later because of [Qwen](#qwen-v2-with-thinking-fixed-in-advance). One pass on known pairs, so this is a reason to adopt it, not a quality figure. [Result](#result-of-the-last-test).

## Proven

1. **The instruction couples the two questions.** `CHECK_PROMPT` in `src/claims/relate.ts`: "Sagt eine Aussage, dass die Regelung der anderen ersetzt, geändert oder aufgehoben wird, gilt ebenfalls true." V1 left this sentence in.
2. **Every false conflict has `sameAttribute: true`.** This holds for all models and settings, counting each pair once per setting. With `false`, no harmless pair became a conflict.
3. **The rule works when the field is right.** `withoutFalseConflict` turns "replaces" into "unrelated" when `sameAttribute` is false, unless subject and attribute have literally the same names. None of the 9 pairs has the same names.
4. **The evidence rule checks existence, not relevance.** `settle` accepts any located quote that says more than a date. "BR-2026-042 ersetzt BR-2026-041 vollständig" is accepted for a price against a financial year.
5. **The same-value rule does not cover "replaces",** by design and pinned by a test. For open conflicts it also misses two pairs, because its word list matches "nachst**ehende**", "**Plus**" and "**Änder**ungslenkung" in names (`stress-763`, `stress-1633`).

## Strongly suggested, not proven

**The replacement sentence flips the field.** Two pairs of cases contain identical statements and differ only in the further passages. Only the second of each has the sentence "BR-2026-042 ersetzt BR-2026-041 vollständig".

| Same statements | Without the sentence | With the sentence |
|---|---|---|
| 54 € against "financial year 2027" | `5fdb78b2` | `5f13ab47` |
| Sonnet V0 | `false`, unrelated | `true`, **replaces** |
| Qwen V0, thinking | `false`, unrelated | `true`, **replaces** |
| Subject of decision 041 against 042 | `42725097` | `e2d8d44f` |
| Sonnet V0 | `true`, compatible | `true`, **replaces** |
| Sonnet V1 | `false`, compatible | `true`, compatible |

Other passages differ too, and there was one pass. Haiku and Qwen without thinking answer `true` in both cases, so for them the clause is not the only cause. "Im Zweifel true" is another candidate.

The field is written before the verdict, so without thinking the verdict cannot influence it afterwards. The coupling comes from the instruction and the passages, not from the output order.

## Causes per pair

In all 9 pairs: extraction usable, context sufficient, wrong field `sameAttribute`, accepted by `settle` and `withoutFalseConflict`. A replacement rule between the **documents** exists in all but `5fdb78b2`. It never applies to the **pair of statements**.

| Pair | Statements | Same subject | Same attribute | Values incompatible | Enough to avoid the error |
|---|---|---|---|---|---|
| `5fdb78b2` | price / financial year | yes | no | no | the attribute names |
| `5f13ab47` | price / financial year | yes | no | no | the attribute names |
| `97fdd570` | financial year / condition | yes | no | no | the attribute names |
| `stress-792` | value / start of the period | yes | no | no | the attribute names |
| `stress-812` | value / what the metric includes | yes | no | no | the attribute names |
| `stress-843` | value / name of the metric | yes | no | no | the attribute names |
| `e2d8d44f` | subject of two decisions | no, two decisions | same kind | no, same value | the decision each describes |
| `stress-763` | dates of two decisions | no, two decisions | same kind | no, same value | the decision each describes |
| `stress-1633` | dates of two decisions | no, two decisions | same kind | no, same value | the decision each describes |

Scopes are comparable or not stated. One weakness in extraction: `stress-763` and `stress-1633` name the subject only as "(die) nachstehende Festsetzung". The passage resolves it.

## Error types, counted separately

On the 15 clear pairs Sonnet was run on: 10 harmless, 1 contradiction, 4 replacements.

| Setting | False contradiction | False replacement | Missed contradiction | Missed replacement |
|---|---|---|---|---|
| Qwen V0 (local default) | 2 | 7 | 0/1 | 0/4 |
| Qwen V0, thinking (9 harmless) | 0 | 3 | 0/1 | 0/4 |
| Haiku V0 | 1 | 8 | 0/1 | 0/4 |
| Haiku V1 | 1 | 7 | 0/1 | 0/4 |
| Sonnet V0 | 1 | 5 | 0/1 | 0/4 |
| Sonnet V1 | 0 | 3 | 0/1 | 0/4 |

- **Open conflict falsely resolved:** only Haiku, `preise-standardpreis-offen`, V0 and V1. This pair was never run with Sonnet.
- **Wrong direction, invalid output:** none in the rows above.
- **Unnecessary abstention:** none on harmless pairs. Qwen with thinking calls 2 of 8 contradictions "unclear".
- **Justified uncertainty** (`reise-bahnklasse`): only Qwen with thinking.
- **Insufficient evidence:** every false replacement, by item 4 above. The quotes themselves were not stored, so this cannot be broken down further.

## What was really sent to Claude

| | Haiku 5.5 | Sonnet 5.5 |
|---|---|---|
| `thinking` | `disabled` | `between_tools` |
| Effort | not sent, default `medium` | not sent, default `high` |
| `max_tokens` | 8000 | 8000 |
| Output | native structured output (`output_config.format`), no tools | same |

- **"Without thinking" is correct.** Anthropic: "In a request without tools, `between_tools` means the model answers without thinking first." It is not merely hidden thinking.
- Anthropic recommends against `between_tools` for JSON tasks that need several steps. It recommends adaptive thinking and the line "Think the problem through before you answer." Sonnet was therefore tested in an unfavourable setting.
- **The adapter did not support this at the time.** Thinking was fixed per model, and effort was never sent. It does handle the rest: it reads only text blocks, and `max_tokens` and `refusal` count as failures.
- Not recorded: stop reason, returned model ID, block types, quotes. No call failed, so no stop reason was `max_tokens` or `refusal`.

Sources: [prompting Sonnet 5.5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5), [thinking](https://platform.claude.com/docs/en/build-with-claude/thinking), [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).

## Smallest change: V2

V2 is V1 plus one changed instruction. No new fields, rules, tables or calls. Proposed text, fixed before the first run:

> sameAttribute: true, wenn beide Aussagen dieselbe Sachfrage zum selben Gegenstand beantworten. Entscheide das unabhängig davon, ob eine Regelung die andere ersetzt, ändert oder aufhebt: Eine Ablösung macht verschiedene Fragen nicht zur selben. Entscheide nach der Bedeutung, nicht nach den Namen: Dasselbe Merkmal heißt oft verschieden, mal allgemein, mal ausführlich, und derselbe Gegenstand kann anders benannt oder nur umschrieben sein. Was eine Kennung bezeichnet, kann eine weitere Stelle klären. Verschiedene Werte, Bezugsgrößen, Geltungsbereiche oder Zeiträume sind kein Grund für false. false nur, wenn die Aussagen sicher verschiedene Fragen beantworten, sodass beide Angaben ohnehin nebeneinander stehen. Im Zweifel true.

**Main risk: a wrong "no" hides a real conflict without a trace.** 3 of the 4 real replacements have different names on both sides (`95b756ed`, `stress-781`, `stress-1453`). With `false` they become "unrelated".

V2 was written knowing the errors, so a gain on these pairs is weak evidence.

## Last test, fixed in advance

Sonnet 5.5, adaptive thinking, effort `high`, `max_tokens` 8000 as in the app, with Anthropic's line. One pass. Switches live in the experiment wrapper only. Stop reason, block types, model ID and the full reply are stored.

| Step | Pairs | Variants | Calls |
|---|---|---|---|
| 1. Pilot | `5fdb78b2`, `5f13ab47`, `stress-792`, `stress-781`, `031fc5e3` | V1, V2 | 10 |
| 2. Rest of the 15 | 10 | V1, V2 | 20 |
| 3. Real conflicts from the labelled pairs | 13 | the better one | 13 |

Step 3 uses existing pairs. Without it, only 5 real conflicts would guard against silent losses.

**Accept** only if no real conflict is lost, no open one is resolved, no direction is wrong, and at most 1 of 10 harmless pairs is a false conflict. Otherwise the test ends without a change. **Stop after the pilot** on technical errors, or if a real conflict is lost in both variants.

**Cost.** Input is about 6,200 to 7,000 tokens per call, $0.012 to $0.014. Thinking length is not known. Assuming 1,000 to 4,000 output tokens, 43 calls cost $1.00 to $2.30. If every call used all 8,000 tokens, they would cost about $4.

The app reserves three attempts at the maximum price, about $0.40 per call. $0.41 of the $1 limit is left, so it would refuse after the first call or two. The test needs `LIMIT_USD = 3` and a release of $2.40. New spending then stops at about $2.

## Result of the last test

Run as planned: 43 calls, no technical error, every answer ended with `end_turn` and contained a thinking block. V1 and V2 tied after step 2. The rule for a tie, the smaller change goes on, was set after the pilot and before step 2. So step 3 ran with V1.

| Sonnet 5.5 | V1, no thinking | V1, thinking | V2, thinking |
|---|---|---|---|
| False contradiction | 0/10 | 0/10 | 0/10 |
| False replacement | 3/10 | **0/10** | 0/10 |
| Missed contradiction | 0/1 | 0/8 | 0/1 |
| Missed replacement | 0/4 | 0/9 | 0/4 |
| Open conflict falsely resolved | 0/1 | 0/9 | 0/1 |
| Wrong direction | 0/4 | 0/9 | 0/4 |
| Unnecessary abstention | 0 | 1 | 0 |
| Justified uncertainty recognised | not run | 1/1 | not run |
| Invalid output | 0 | 0 | 0 |

With thinking, V1 covers the 15 stored pairs and the 13 labelled real conflicts. The other two columns cover only the 15.

**Pairs that changed against V1 without thinking**

| Pair | Before | Now | Why |
|---|---|---|---|
| `5f13ab47` | replaces | compatible | `sameAttribute` is now `false`; it quotes the price and the financial year instead of the replacement |
| `stress-792` | replaces | compatible | `sameAttribute` is now `false`; it quotes the value, the start of the period and the register |
| `stress-843` | replaces | compatible | `sameAttribute` is now `false`; it quotes the register entry that defines the metric |

**One weaker verdict:** `reise-abrechnungsfrist`, a contradiction, became "unclear". One month is worded as a request, six weeks as a limit. It stays visible as an open conflict. Qwen with thinking did the same.

**Evidence is better, not perfect.** "Compatible" for `97fdd570` rests partly on "Beide betreffen denselben Standardpreis", which does not show that the two statements agree. The verdict is right, the quote is weak.

**What this says about the cause.** The coupled instruction is a real flaw, but with thinking Sonnet is not misled by it. V2 removes the sentence and gains nothing on these pairs.

**Not shown:** Sonnet with today's definition and thinking. How much V1 adds to thinking is therefore unknown. Also open: variation between passes, the 7 harmless labelled pairs, and unseen documents.

**Cost.** $1.09 in the app's count. That includes one call that was interrupted at the start and is counted at the maximum price, $0.095 instead of about $0.015. Per call: about 950 output tokens, 8 seconds, $0.024. The longest output had 1,747 tokens, far below the limit of 8,000.

Raw data: `experiments/claims/results/diagnose-pruefung-claude-sonnet-5-5-thinking-*.jsonl`, with full replies.

## Adopted in the app

**Superseded the same evening:** V2 is now the prompt, see the [last section](#adopted-v2). The text below describes the state with V1.

Since 2026-12-16 on branch `evaluation`: V1 is the prompt of the second check for all models, and Sonnet thinks in the second check. Compared offline for one pair, the app's request is identical to the measured one, apart from the random block markers. Comparison and extraction are unchanged. **Not yet tried in the app with real documents.**

`pnpm versuch:diagnose` follows the app: V1 is now the app's prompt and V0 restores the old one. Sonnet runs only with `--thinking`. The numbers without thinking need commit `f506365` or earlier.


- **The prompt is shared by all models.** V1 without thinking barely changes Qwen (9 to 8 of 17 false) and loses one more real conflict with Haiku.
- **One model does everything.** `ANCS_KNOWLEDGE_MODEL` sets extraction, comparison and second check together. Sonnet for the second check alone, with a cheaper model for the rest, needs a small change and is not built.
- **Old verdicts.** With a local model, a new `RELATE_VERSION` repeats extraction as well, because both versions share one hash. With Claude, finished documents are **not** repeated and old verdicts stay. For the hand-in, a fresh import of the demo documents is enough.
- **Qwen and Haiku still make false replacements.** `docs/user/setup.md` now recommends Sonnet and names this limit. Not built: a rule that shows "replaces" as "unclear" unless subject and attribute have literally the same names. It would also turn 3 of the 4 real replacements among the 15 stored pairs into "unclear".

## Qwen: V2 with thinking, fixed in advance

Added on 2026-12-16, 22:40, before the first call. No Claude calls. On the local test machine, at most 40 minutes.

**Why.** The committed demo database holds verdicts from before the change. Two of its four conflicts shown as resolved are wrong (`97fdd570`, and `42725097` with `e2d8d44f`). Without Claude only Qwen can judge them again, and with V1 and thinking it still reports two false replacements (`5f13ab47`, `97fdd570`), both with `sameAttribute: true`. V2 changes exactly that field and never ran with Qwen.

| Step | Pairs | Variants | Calls |
|---|---|---|---|
| 1 | all 37 | V2, once | 37 |
| 2 | the 9 stored pairs of the demo | V1 and V2, twice | 36 |

The comparison for step 1 is the V1 run of 20:34 UTC (21:34 local time) on the same 37 pairs.

**V2 is better** only if it has fewer false conflicts than V1 and loses no real one, resolves no open one and has no wrong direction, in any pass. Otherwise V1 stays. No further variant after this.

### Result

**V2 meets the rule, with a small margin.** 73 calls in 38.5 minutes, no invalid output. A first start failed on the host name of the local test machine before any call.

| Qwen with thinking, all 37 pairs, one pass each | V1 | V2 |
|---|---|---|
| False contradiction | 0/17 | 0/17 |
| False replacement | 2/17 | 1/17 |
| Missed contradiction | 0/8 | 0/8 |
| Missed replacement | 0/9 | 0/9 |
| Open conflict falsely resolved | 0/9 | 0/9 |
| Wrong direction | 0/9 | 0/9 |
| Unnecessary abstention | 2 | 0 |
| Justified uncertainty recognised | 1/1 | 1/1 |

**The 9 demo pairs, three passes per variant** (the pass above and two more). 5 are harmless, 3 are real, 1 is disputable.

| Harmless pair | V1 false | V2 false |
|---|---|---|
| `5fdb78b2` | 0/3 | 0/3 |
| `42725097` | 0/3 | 0/3 |
| `5f13ab47` | 1/3 | 0/3 |
| `e2d8d44f` | 1/3 | 0/3 |
| `97fdd570` | 2/3 | 1/3 |
| Together | 4/15 | 1/15 |

All three real pairs were right in all six passes.

- **One pass proves little.** Three of the five harmless pairs change their verdict between passes of the same prompt, at temperature 0.
- In the V2 passes where `5f13ab47` and `97fdd570` are right, `sameAttribute` is `false`. The one remaining error has `true`. This fits the cause found above.
- **`97fdd570` is not solved,** only less frequent.
- The pairs are known, and V2 was written knowing the errors. Some GPU load during the run came from elsewhere, so the times are rough.
- With Sonnet, V2 ran on 15 pairs only, with 5 real conflicts. V1 ran on 18 real ones.

### Adopted: V2

Decided on 2026-12-16. V2 is the prompt of the second check for all models, on branch `evaluation`. `pnpm versuch:diagnose` follows: V2 is the app's prompt, V1 and V0 restore the earlier ones.

- **Risk with Sonnet:** V2 was checked on 5 real conflicts only, V1 on 18. No error in either.
- **Old verdicts:** a local instance evaluates its documents again at the next start. With Claude they stay as they are.
- **Demo database, still the old verdicts.** The night run judges its 9 pairs three times with V2. Only unanimous verdicts are taken over, the rest becomes "unclear". The replacement itself follows after Lisa has seen the result.
