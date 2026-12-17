# 0001: Embeddings via OpenAI, bge-m3 locally for now

As of 2026-12-17 · Decided by Lisa on 2026-12-15 · Since 2026-12-17 the model is chosen in `/admin` ([admin.md](../architecture/admin.md#design-decisions)), the server setup chooses `text-embedding-3-small` ([deploy.md](../user/deploy.md))

**Decision:** On the Hetzner server the embeddings come from OpenAI. While developing on the Mac, bge-m3 runs via Ollama for now, without key or cost. No embedding model runs on the server.

**Consequences:**
- Vectors from different models are not comparable. Model and dimension are stored with every embedding. The search only compares vectors of the same model, a switch means re-embedding.
- Recall measured with bge-m3 does not apply to the server. Thresholds, measurement A/B/C and the held-out cases run with the OpenAI model.
- Document texts and search queries can go to two providers: Anthropic and OpenAI. The data-flow notice in the app names the providers that are configured.
- If OpenAI is down, the keyword search remains. The search status is then `teilweise` (partial).

**Open, to be decided by experiment 2 (the OpenAI part has not run):** `text-embedding-3-small` (1536 dimensions, about $0.02 per million tokens) or `text-embedding-3-large` (3072, about $0.13). Prices derived from the pages per dollar in the OpenAI docs.

## Experiment 2, bge-m3 part

Measured on 2026-12-15 on the development cases: 132 passages, 76 pieces of evidence in 36 cases, 4 cases without evidence. Pure vector search. Repeatable with `pnpm versuch:embeddings`, raw data in `experiments/embeddings/results/`.

| k | at most possible | text only | with title and headings | Chance |
|---|---|---|---|---|
| 1 | 36 | 34 | 35 | 0.8 % |
| 3 | 72 | 63 | 66 | 2.3 % |
| 5 | 76 | 69 (90.8 %) | 71 (93.4 %) | 3.8 % |
| 10 | 76 | 75 (98.7 %) | 75 (98.7 %) | 7.6 % |
| 20 | 76 | 76 | 76 | 15.2 % |

- "At most possible": Many cases have several pieces of evidence, only one fits at rank 1. The values at k = 1 and 3 should therefore not be read as a percentage of 76.
- Title and heading path go into the input for now. The lead of two pieces of evidence at k = 5 is too small to count as proof, with OpenAI both variants will be measured again.
- The only evidence beyond rank 10: `urlaub-teilurlaub/anwendung` (rank 13 and 19). The question names only dates, the evidence refers to a paragraph.
- From k = 10 on there is hardly any room left for differences. The OpenAI comparison has to rely on k = 3 and 5 and on the individual ranks. If small and large are level there, the price speaks for small.
- The corpus is small. The measurement says nothing about larger notebooks.
