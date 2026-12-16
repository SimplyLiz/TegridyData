# Novara Evidence Challenge

Sixteen short fictional documents with known hard cases: negation, exceptions, units, scope, drafts, partial supersession, two-column PDF, a page without text, harmless injected instructions. It complements the [Novara demo](../../docs/user/novara.md) and runs in a notebook of its own.

**Development material.** Not a holdout and not part of the 60 benchmark cases. Rules and reporting: [evaluation protocol](../../docs/evaluation/PROTOCOL.md).

| Path | Content |
|---|---|
| `01_Initial/` | 13 documents to start with |
| `02_Live_Uploads/` | 3 documents, uploaded or selected only where a case says so. D18B is a new version of D18A |
| `gold/qa_cases.json` | 43 questions with the exact document selection, expected facts, evidence and forbidden claims |
| `gold/expected_claims.json`, `gold/expected_relations.json` | 14 claims and 8 relations, expected in substance, not in wording |
| `gold/metamorphic_cases.json` | 12 state tests |
| `gold/manifest.json` | Document IDs, paths and SHA-256 |

- **Never import `gold/` or this file into a notebook**, and never put their content into prompts.
- No rules in prompts or code for Novara, Relay or individual numbers.
- The third page of D23 has no text layer on purpose. The app has to show that it is missing. OCR is not expected.

`pnpm exec vitest run experiments/novara-challenge` checks files and evidence without a model. **Known failure:** the two columns on page 1 of D23 are mixed line by line during extraction, so the evidence for Q34 is not in the text. No model run so far.
