# Novara – Counterevidence Stress Pack (v1.0)

Independent fictional notebook for **development diagnostics**, designed on 16 December 2026. All business records and future dates are synthetic. Not the official holdout, not an external benchmark, and not a release blocker.

## Contents

- `01_Initial/`: 36 source documents across six independent topic families (9 PDFs in the complete corpus, 27 Markdown and 6 text files overall).
- `02_Live_Uploads/`: six explicit precedence decisions, one per family.
- `03_Evaluation_DO_NOT_INGEST/`: 30 QA cases, 18 relation checks, six reversible state sequences, evidence role mappings and hash manifest. Never import this directory. The instruction files are for the coding agent/evaluator, not the answer model.

Topic families: Nimbus recovery, Helio escalation, Atlas retention, Fjord replacement shipping, Mosaik credit approval, Quarz sign-offs. These are unrelated to the previous Novara products. Four families have an inline mapping from rule ID to subject, two need a separate registry. Twelve distractors contain related metrics, actual observations or other non-binding values. Six independent scope controls contain legitimate other-category values. Six abstention controls ask for unspecified values.

## How to run

1. First audit the existing Novara Evidence Challenge, as agreed. If there is enough intervention coverage, finish that experiment first.
2. Import all 36 initial sources into one separate notebook (no per-question source filtering). Run initial cases against the same snapshot. For the six resolved cases, add all six live uploads and use one new snapshot with all 42 sources. All questions refer to January 2027; scenario as-of date 15 January 2027.
3. Run retrieval-only B/C/D comparison on both states after real knowledge extraction, before generating answers. For D the original passages must be identical to C. Inspect relation hints separately.
4. Use optional core states only as a **secondary** corpus-size diagnostic. The 24 core docs are a fixed subset, not a way to tune B. No artificial top-k reduction. All test cases and evidence are predeclared.
5. Then generate answers, if justified, using the existing harness and frozen configurations. The official holdout remains untouched.

Read `03_Evaluation_DO_NOT_INGEST/Chatty_Prompt.md` for exact procedure. `manifest.json` maps evaluator IDs to paths and hashes. IDs such as NIM-A/NIM-B are evaluator-only labels: never add them to source metadata or model prompts; use the app's native identifiers.

## Limitations

This intentionally compact synthetic corpus has 6 independent families, not 30 independent observations; direct/paraphrased questions and state changes reuse evidence. Many documents share a procedural style. Corpus construction targets anticipated retrieval failure modes; no actual B/C runs were performed during creation. It is not guaranteed B misses any counterpart, and no advantage of C/D is implied. Source files are short and the exercise is about lexical/relational retrieval, not long-document scaling or PDF parser robustness. Do not mix with the official baseline or holdout.
