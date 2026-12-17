# Research backlog

As of 17 December 2026. Everything here waits until after the hand-in. Nothing is lost: each entry says what we know, what is open and where to start. The release plan is in [ROADMAP.md](ROADMAP.md), the wider question in [research.md](user/research.md).

## 1. Knowledge model

### What the code does today
Checked on 2026-12-16 by reading the code and by running `computeStates` and `selectPlaces` on a copy of the stress pack database, without any language model call.

- **One `relation` row already is one derivation.** Several rows for a pair mean OR, several pieces of evidence in a row mean AND. If one of two separate rows for "supersedes" loses its source, the other one still holds.
- **A contradiction has no premises.** `settle` stores an empty evidence list, and the state function ignores evidence of contradictions. Deselecting a connecting source changes nothing.
- **A superseded source still proves things.** Evidence is checked for being selected, not for being contested or superseded itself.
- **"Unrelated" is final.** `conflictsFor` skips these pairs, so a register uploaded later does not reopen them. Documents that arrive later can settle a conflict between other documents, but not establish one.
- **"Unrelated" mixes four cases:** other topic, unsupported statement, statement that is not in force, rule against false conflicts. "Never compared" is not recorded.
- **"Compatible" turns into "disputed"** when its evidence is deselected, even if nobody ever found a contradiction.
- **The result can depend on the import order:** the ten candidates depend on what is already there, the two sides are shown differently, and the first verdict on `supported` stays.
- **One version hash for extraction and comparison.** A new comparison prompt extracts every document again. Rules in code (`settle`, `withoutFalseConflict`) are not part of the hash, so changing them leaves old relations in place.
- **No circular reasoning:** evidence points only to original text, never to another relation. Keep it that way.

### Identifier bridges
Atlas: one document sets 180 days for "DG-09", another 90 days for audit logs, and only the register says that both are the same. Mosaik (FI-28) follows the same pattern. Both conflicts are missed: Atlas was classified as unrelated, Mosaik was never a candidate. `selectPlaces` already ranks the register fourth of six for both pairs, but they never reach the second check.

Smallest version, not built:
1. Separate versions for extraction and comparison.
2. Use an identifier in a quote to find the passage that explains it, and from there further candidates. They go straight to the second check.
3. Store the connecting passage as evidence of the contradiction, one row per passage. Without it, the pair is "to be clarified".
4. For a "supersedes" that needs a bridge, also store the conditional contradiction. Otherwise it returns without its premise when the clarification is deselected.
5. A new document that contains a known identifier reopens the affected pairs, also unrelated ones.

The same identifier alone never proves identity. The mapping is not stored as knowledge of its own, because one wrong mapping would then affect every pair.

**First step:** send both pairs through today's second check, three times each.

### Larger ideas
- **Conflicts between more than two statements**, such as three expenses of €40,000 against a budget of €100,000. Needs a derivation with members and roles, and typed amounts. To keep the way open: no unique constraint on a pair, never merge rows, evidence stays on original text.
- Derivations over several steps, and passing on that a source is superseded or contested.
- Independence from the import order.
- A history of withdrawn conflicts. The state depends only on the current sources, "withdrawn because source C is gone" belongs in the knowledge diff.
- Reading: de Kleer, [An Assumption-Based TMS](https://doi.org/10.1016/0004-3702(86)90080-9) (1986), and [Maintenance of Datalog Materialisations Revisited](https://www.sciencedirect.com/science/article/pii/S0004370218307495). Neither was accessible to us in full. As long as derivations have one step and the state is computed from scratch, their algorithms are not needed.

## 2. Evaluation
- **Why are conflicts false?** A pilot with Qwen and Claude is done: the missing thinking and the definition both play a part. Sonnet without thinking also repeats 6 of Qwen's 9 false conflicts, and the narrower definition (V1) halves its errors. Thinking with the register passage also finds both missed conflicts. Sonnet with thinking and V1 then made no false conflict on 10 harmless pairs and lost none of 18 real ones. One pass on known pairs. The app now uses thinking and a later definition, V2 (`caf0b85`), measured with Qwen only: no false conflict on the demo pairs in three passes, while V1's false conflicts changed between two passes. Open: V2 with Claude, how much the definition adds to thinking, and variation between passes. [Diagnosis](checks/2026-12-16-second-check-diagnosis.md), [causes and last test](checks/2026-12-16-second-check-causes.md), [night run](checks/2026-12-17-night-run.md)
- **Judge** (T6, T8): grade the last 50 calibration answers, freeze it, then validate it on 40 independent answers. [State](checks/2026-12-16-judge-calibration.md)
- **A against B with Claude** (T7), an independent judge and three runs.
- **C and D:** the stress pack audit stopped at 24 of 42 documents, without any register. [State](checks/2026-12-16-retrieval-audit.md). The development run A to D with three runs (2026-12-17) is recorded but not graded, see [measurement.md](architecture/measurement.md).
- **Holdout**, exactly once, with a blinded sample (T21). [Protocol](evaluation/PROTOCOL.md)
- New methods against hallucinations.

## 3. Speed and cost
- **Bundled classification:** dry run and comparison script are built, no model was called. 48.6 % of today's input for this step. Measure once the input of the classification is settled. [Plan](plans/2026-12-16-bundled-classification.md)
- **Candidate selection** never offers two labelled conflicts (`homeoffice-tage-kassel`, `reise-bahnklasse`), nor Novara 11 against 06, so the outdated Alpenblick answer is not marked ([night run](checks/2026-12-17-night-run.md)).
- Parallel calls, and comparing fewer statements such as file numbers, dates and publishers. Measure first that no conflict is lost.
