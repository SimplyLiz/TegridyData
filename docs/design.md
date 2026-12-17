# Design: a document notebook with conflict detection

> The design this project was built from, written on 2026-12-15 before the first line of code and kept as written. The product is now called TegridyData. Where the build deviated from it is listed in the [journal](journal.md#turning-points); the current state is in [status and limitations](status.md).

## 1. Goal

**Task:** Upload documents, ask questions, get answers that point to the passages in the sources.

**Our addition:** Ordinary RAG finds two contradictory decisions and still states one price. This app shows the contradiction, says what is missing to resolve it, and changes its answer as soon as a document settles the question.

**Guiding idea:** Documents are not just filed, they are analysed ("erschlossen"). The original is kept as a versioned source. From it a body of knowledge is built in which every statement points to its place in the original. After every upload the app shows what changed in the knowledge.

**Scope:** Application project, prototype, login, run on a rented server. Originally one user; since 2026-12-16 several users, each with their own notebooks.

**Done means:**
- Clicking a citation highlights exactly the cited passage in the original.
- If the answer is not in the sources, the app says so.
- The demo from section 9 runs live on the server.
- The README shows measured results, including the bad ones.

## 2. Scope

| In | Deliberately out |
|---|---|
| Notebooks | Audio, sharing, user management |
| Upload: PDF, DOCX, Markdown, TXT | OCR: scans without text are detected and rejected |
| Ticking and unticking sources | Graph view, graph in retrieval |
| Streamed chat with follow-up questions | LLM reranker |
| Source view with highlighting | Adaptive paths, local language models |
| Knowledge view: searchable ("durchsuchbar") table of all statements with evidence and state, filter for conflicts, dismiss a conflict | MCP server, public API |
| Upload a new version of a document | Percentage values for "confidence" |
| **Knowledge diff** after every import | Timeline, questions about earlier states of knowledge |
| Visible import status per step | Saving model answers as new knowledge |

## 3. Rules that always apply

Every rule gets at least one test.

1. **The original text is immutable.** A new edition is a new version with its own hash.
2. **Every citation is verifiable.** `text.slice(start, end)` yields exactly the cited text. Otherwise the citation is not shown and the error is logged.
3. **A search failure is not "nothing found".** They are separate states, in the interface too.
4. **Doubtful material is marked, never hidden.** Search does not filter by knowledge state.
5. **Newer does not mean valid.** Superseding needs a verbatim evidence passage or a decision by the user.
6. **The model assigns no confidence values.**
7. **The knowledge state lives in the database**, not in the chat history.
8. **Everything derived can be regenerated.** Passages, statements and relations can be rebuilt from the originals at any time. User decisions are stored separately.
9. **The original text is always directly searchable.** A missed statement must never make a passage impossible to find.
10. **Only documents create knowledge.** Model answers never become a source.

## 4. Architecture

```
Import:
  1 registrieren   Hash, Version, Original speichern
  2 lesen          Text, Positionen, Überschriften, Dokumentdatum
  3 zerlegen       Passagen
  4 indexieren     Embeddings, Stichwörter          → „durchsuchbar“
  5 erschließen    Aussagen mit wörtlichem Beleg
  6 abgleichen     Relationen zum vorhandenen Wissen → „erschlossen“
  7 Diff zeigen

Frage → eigenständige Suchfrage → Hybrid-Suche → Gegenstellen ergänzen
      → Claude mit Citations → Zitate prüfen → Antwort + Zustand
```

(Diagram labels in German as in the original. Import: 1 register: store hash, version, original; 2 read: text, positions, headings, document date; 3 split: passages; 4 index: embeddings, keywords, "searchable"; 5 analyse: statements with verbatim evidence; 6 compare: relations to existing knowledge, "analysed"; 7 show diff. Question: standalone search query, hybrid search, add counterpart passages, Claude with citations, check citations, answer plus state.)

Every step stores its result and can be repeated on its own. Step 5 saves per passage: if it stops at passage 80 of 100, it resumes there, and the app shows "80 of 100 analysed". If step 5 or 6 fails, the document stays searchable and the app shows that the comparison is missing.

**Three things are independent of each other:** how far a document has been processed, which versions the user has selected, and for which period a statement holds.

**New edition:** After step 4 it becomes the selected version in one transaction. This changes only the selection and creates no supersession. The old version stays stored and can be selected again, for example for questions about the previous year.

**Jobs:** Import steps are idempotent and resume after a server restart. Per notebook, at most one import publishes at a time. Every answer reads a fixed state. Every change to sources, selection, knowledge or decisions raises the notebook's revision.

### Stack
- TypeScript throughout: React + Vite, a slim HTTP server, answers via SSE
- SQLite for data and the keyword index (FTS5), originals as files
- Vectors as BLOBs in SQLite, exact comparison in-process. A vector database is not needed for a few thousand passages.
- pdf.js for extraction **and** display, so the positions match
- Official Anthropic SDK, no LangChain
- Language model and embeddings each behind a small interface, replaced by fakes in tests

Libraries and versions are checked against the current documentation during setup.

### Data model

| Table | Main fields |
|---|---|
| `notebook` | name, revision |
| `source` | notebook, title |
| `source_version` | source, hash, original file, document date, selected, status |
| `document_text` | version, parser version, extracted text, positions. Immutable: a new parser adds a new row, old citations keep pointing to the old one |
| `import_run` | version, step, status, progress, error, version of parser, model and prompt |
| `passage` | document text, start, end, page, heading path, hash of content and heading path, embedding with model and dimension |
| `claim` | passage, import, subject, attribute, value, unit, negated, modality (holds, proposed, rejected, hypothetical), scope, period, supported (yes, no, unchecked), start, end |
| `relation` | statement A, statement B, kind, scope and period of the relation, open clarifying question, import |
| `relation_evidence` | relation, document text, start, end. The evidence passage may come from a third document |
| `decision` | User decision: conflict dismissed or precedence set, with reason, evidence passages of both sides and revocation |
| `message` | question/answer, search status, answer status, revision of the notebook, selected versions |
| `citation` | answer, text span of the answer, document text, start, end, state of the cited statements at the time |

Only two things are versioned: **documents** and **import runs**. Statements and relations belong to an import run and need no version number of their own.

## 5. The five hard parts

### 5.1 Sentence-exact citations
For PDFs Claude only returns page numbers, for plain text it returns character positions. Therefore:
1. We extract the text ourselves and store page and coordinates for every piece of text.
2. Every retrieved passage goes to Claude as its own plain-text document with citations enabled. Title and document date go in the non-citable field `context`.
3. Position in the passage + start of the passage = position in the document = rectangle on the page.
4. Text normalised for search is kept separately. Citations always point to the extracted text.
5. DOCX, Markdown and TXT have no pages. The viewer shows the extracted text with headings there and highlights by character position.

**Risks:**
- JavaScript counts UTF-16 units. Whether the API counts the same way is settled **first of all** by a test with emojis and umlauts.
- The API splits plain text into sentences itself. Whether this gives usable citations for tables is settled by the same test. Fallback: custom content blocks, where we set the boundaries ourselves.
- Columns, tables, hyphenation and headers: separate test documents.

### 5.2 Search
1. Follow-up questions become standalone search queries ("And for new customers?").
2. Vector search and keyword search both run. The best vector hits stay, keyword hits add to them. Reciprocal Rank Fusion was planned, the measurement spoke against it (`docs/decisions/0002-keyword-search.md`). Ties are broken by a fixed ID order.
3. Search runs on small passages that end at paragraph boundaries. Claude receives them unchanged.
4. If one search method fails, the status is `teilweise` (partial) and the answer points this out. If both fail, there is no answer, only an error message.

FTS5 has no German word stems or compound handling. Whether the trigram tokenizer helps is decided by the measurement.

### 5.3 Conflicts
**At import:**
1. A model extracts statements as structured output. Each needs a verbatim quote that occurs as a substring of the passage. Otherwise it is discarded. Conditions that apply to the whole document ("applies only to Austria") are searched for first and passed to every passage as context.
2. Embeddings as well as equal subjects, attributes and document names deliver **candidate pairs only**, without duplicates and with a fixed upper limit per statement. They decide nothing.
3. A model classifies all candidates of one statement in a single call: `gleich` (same), `vereinbar` (compatible), `widerspricht` (contradicts), `löst ab` (supersedes), `unklar` (unclear) or `ohne Bezug` (unrelated). Scope and period decide. Only statements with the modality `gilt` (holds) can contradict or supersede: "62 € was rejected" is not a price.
4. For `widerspricht` and `löst ab`, a second call checks two things. First: do the passages really support both statements? If not, the statement counts as unsupported and triggers nothing. Second, only for `widerspricht`: is there a reading in which both are true?
   - Verbatim evidence: `vereinbar`.
   - Only a hint in the text, for example one side names a customer group and the other does not: `unklar`.
   - Pure speculation without a text passage: it stays `widerspricht`.

   In the last two cases the reading appears as an open clarifying question ("Do the prices apply to different customer groups?").
5. `löst ab` requires a verbatim evidence passage. If it is missing, it stays `widerspricht`.
6. **Clarification works in both directions.** If a new statement fits an open conflict, the model checks both sides together with the new passage. If a new conflict arises, the app searches the existing material for clarifying passages. So document C resolves the conflict between A and B, no matter whether it comes first or last.

**The state is computed, not stored.** It is a pure function, independent of database and model, of the selected versions (called "active" below), relations with their evidence passages and the user's decisions:

| State | Condition |
|---|---|
| not yet compared (`noch nicht abgeglichen`) | step 6 is not complete for this statement |
| no known contradiction (`kein Widerspruch bekannt`) | compared, with no open contradiction. This does not mean "true" |
| disputed (`umstritten`) | contradicts a statement that is neither superseded nor has its conflict dismissed |
| to be clarified (`zu klären`) | relation `unklar`, no open contradiction |
| partly superseded (`teilweise überholt`) | the supersession applies only to part of the scope or period |
| superseded (`überholt`) | an active statement supersedes it, or the user gave the other side precedence |

| Scenario | Result |
|---|---|
| B supersedes A, C supersedes B | A and B superseded, C holds |
| Cycle of any length | all involved disputed |
| B supersedes A only for new customers | A partly superseded, still holds for existing customers |
| Two clarifications contradict each other | neither resolves it, the conflict stays open and shows both |
| Source of the evidence passage unticked | supersession lapses, conflict open again |
| New document contradicts a user decision | decision stays in force, marked "bitte prüfen" (please check) |

Two further rules:
- **Evidenced relations depend on their evidence source.** `löst ab` and `vereinbar` hold only as long as the source of the evidence passage is active. If the clarification is unticked, the conflict is open again.
- **Supersession is not inherited.** `gleich` groups only for display and search. If 54 € also appears in a customer contract, a new decision does not void the contract. After step 6, each pair is checked individually.

"Insufficient" is not a property of a statement, but the result of a question without matching evidence.

This means no invalidation cascade is needed. If a source is unticked or replaced, the new state follows by itself.

**At question time:** If a retrieved passage has a relation, the counterpart passage and the relation's evidence passage join the context, even if search did not find them. The model is also told the kind of relation and the state, so that answer text and display do not contradict each other. Exactly one step, no loop.

**Old answers** are kept, with a button to ask again. Two levels:
- The notebook revision is newer: neutral note "The collection has changed since this answer". This also catches cases where a new document changes the answer without touching a cited statement.
- The state of a cited statement has changed: clear warning "A piece of evidence for this answer is now disputed or superseded".

### 5.4 Knowledge diff
After every import the app shows what changed. Every row is clickable and leads to the passage in the original.

| Kind | Meaning |
|---|---|
| new | statement without a counterpart in the existing material |
| changed | new version of the same document states a different value |
| dropped | targeted check confirms: the new version no longer says this |
| not found again | statement is missing after the import, the check is inconclusive or failed |
| confirmed | another source says the same |
| contradicts | open conflict |
| supersedes | with verbatim evidence passage |

**Document version is not knowledge version.** If only the layout or a typo changed, the diff is empty.

**New edition or new document?** The user decides at upload. For a similar name or content, the app suggests "new edition". What this does is described in section 4.

**The main risk is phantom changes.** A model does not extract exactly the same thing on a second run. A naive comparison would then report changes that do not exist. Therefore:
1. Passages with the same hash keep their statements. Only changed passages go to the model again. The hash ignores differences in whitespace and line breaks but includes the heading path: "Neukunden" (new customers) becoming "Alle Kunden" (all customers) is a real change. Only the meaning is carried over, source positions are determined anew in the new text. If a condition for the whole document changes, or the version of parser, prompt or model, the whole document is analysed again.
2. For changed passages, old and new statements are compared with the same pair comparison as in 5.3. `gleich` creates no entry, even if the wording differs.
3. If the verbatim evidence is missing **and** there is no matching new statement, a targeted call checks whether the new text still supports the old statement. Only then is it "dropped".
4. A new import run of the same version with a better prompt or model does not appear as a change of the source. Deviations are listed in the import report under "anders erschlossen" (analysed differently).

### 5.5 Answer and abstention
- Citations and structured outputs cannot be combined in one call. The state therefore comes from the database, not from the answer.
- Every answer has a visible status: `wird erzeugt` (being generated) → `wird geprüft` (being checked) → `fertig` (done) or `unvollständig` (incomplete). Streamed text counts as provisional until the check ends. `fertig` means: the references are technically correct. It does not mean "true".
- If a citation is invalid, the sentence is marked as unsupported and the answer is `unvollständig`.
- Sentences without a citation are recognisable in the interface as unsupported.
- Before reading the answer, `stop_reason` is checked (refusal, truncated).
- Every question is a new call with the previous history as text and fresh passages.

**Models:** Answers use Claude Opus 5.5. Whether a smaller model is enough for extraction and pair comparison is decided by the measurement.

**Embeddings:** Anthropic offers no model of its own. On the server the embeddings come from OpenAI, during development for now from bge-m3 on the Mac (`docs/decisions/0001-embeddings.md`). Experiment 2 decides the model size. A switch means: embed everything again.

## 6. Security and operation

- One login: password as a hash, session cookie (`HttpOnly`, `Secure`, `SameSite`), limited failed attempts
- Limits for file size, page count and unpacked DOCX size. The file type is checked by content.
- Text from documents is never an instruction: the model has no tools, output is rendered without raw HTML. This does not protect against false statements in the collection, so attacks on extraction, pair comparison and answer are tested.
- Daily limit for API costs and a separate budget per import, reserved before every call. When it is used up: "Searchable, knowledge comparison incomplete", resumable later
- Deleting a source removes file, texts, passages, statements and relations. Old answers remain, their citations show "Source deleted"
- Backup of SQLite and original files, restore rehearsed once
- Keys only on the server, never in the repo or browser
- Docker Compose behind a reverse proxy with automatic TLS, data on a volume
- Only fictional or public documents in the demo. The README and the upload dialog say that content goes to Anthropic and OpenAI.

## 7. Tests

| Level | What |
|---|---|
| Unit | Cutting passages, fusion, state function, citation check |
| Property | For arbitrary text, including emojis and umlauts: positions always yield the original text |
| Order | The same documents imported in a different order give the same state, with recorded model answers |
| Reversal | Unticking a clarification reopens the conflict, ticking it again closes it |
| Integration | Import and question with recorded model answers, failure of each search method in turn |
| End-to-end | Login, upload, question, click on a citation, highlight visible |
| Real API | Started by hand: a small smoke test, plus decision A, decision B and clarification in all 6 orders |

CI runs without API keys and without cost.

## 8. Measurement

**60 cases** about a fictional company and some public documents: 40 for development, 20 held out and evaluated only once at the end. Expected answers and evidence passages are fixed before the conflict logic is built. They are split by document family: no document and no scenario appears in both parts.

| Category | Cases | Development | Held out |
|---|---|---|---|
| Simple facts | 12 | 8 | 4 |
| Several documents | 10 | 7 | 3 |
| Real contradictions | 10 | 7 | 3 |
| **Apparent contradictions** | 10 | 7 | 3 |
| Validity over time, supersession | 8 | 5 | 3 |
| Not answerable | 7 | 4 | 3 |
| Instructions in the document | 3 | 2 | 1 |

**Variants, same answer model:**
- A: all documents in context
- B: hybrid RAG
- C: hybrid RAG with conflict logic

All three get the same instruction to name contradictions and not to answer when evidence is missing. Otherwise the comparison measures the prompt instead of the conflict logic. B and C have the same upper limit for context tokens, the actual consumption is reported too.

In addition, two single comparisons in B: without keyword search, without rewriting the question. And one in C: statements as an additional search path that leads to the passages in the original. It stays only if it improves recall, conflict detection or token consumption.

**Knowledge diff, separately:** 6 document pairs with known changes. In 2 of them the diff must be empty: once only the layout changes, once only a typo in the evidence. In another one only the heading changes, and the diff must show that. This is checked by code.

**Metrics:**
- Recall of the evidence passages
- Recall of extraction: which expected statements were found?
- Recall of candidates: which real conflicts reach the pair comparison?
- Answer correct
- Citation supports the statement
- Conflicts detected
- **false conflicts**, `unklar` counted separately
- Conflicts resolved correctly, **wrongly marked as superseded**
- Extraction: false statements, false scopes
- Share of unsupported sentences
- correctly abstained
- Cost and duration, separately for import and question

**Honesty:**
- Results as absolute numbers ("8 of 10"), because percentages mislead with so few cases.
- Every case runs three times, variation is shown.
- What code can check, code checks. Where a model grades, a hand-checked sample follows.
- The README calls the measurement exploratory: 3 held-out cases per conflict category do not prove general superiority.
- If C does not beat variant B, the README says so.

## 9. Demo

1. Upload the business documents of the fictional company
2. Ask a factual question, click the citation, the passage is highlighted
3. Ask for the standard price: decision A says 54 €, decision B says 62 €, the app shows the conflict
4. Ask for the price for new customers: different scope, **no** false alarm
5. Upload the clarification: the knowledge diff shows that 62 € holds and 54 € is superseded. The old answer is flagged. Untick the clarification: the conflict is open again. Then tick it again
6. Ask something that is not written anywhere: the app says so
7. Show the measurement results

## 10. Phases

Every phase ends runnable and with green tests.

| Phase | Content | Done when |
|---|---|---|
| **0 Foundations** | Repo, CI, test documents, 60 cases, two experiments: character positions of the API, embedding model | Both experiments are decided and documented |
| **1 Thin slice** | Fix layout for chat, sources and knowledge, login, TXT and PDF upload, import steps 1 to 4 with versions, vector search, answer with clickable citation, **deployment** | Step 2 of the demo runs on the server |
| **2 Complete product** | Notebooks, DOCX/Markdown, hybrid search, follow-up questions, source selection, error states, measurement A versus B | **Ready to hand in** |
| **3 Knowledge** | Import steps 5 to 7: statements, relations, state, knowledge diff, knowledge view, flagged old answers | Steps 3 to 5 of the demo run |
| **4 Completion** | Measurement C, held-out cases, polish of the interface, README, architecture decisions | The complete demo runs twice in a row without errors |

**Stop rule for phase 3:** If, after two revisions, the app still reports more than 1 of the 7 apparent contradictions as real on the development cases, we show as a conflict only pairs with identical subject, attribute, scope and period. All others appear as "to be clarified" (`zu klären`). How many of the 7 real contradictions are lost as a result is stated in the README.

## 11. Open decisions

| Question | Proposal |
|---|---|
| Language model | Claude API |
| Interface language | German |
| Server | A small rented server is enough, no embedding model runs there |
| Access for the reviewers | A separate password, change it after the process |
| Rights to the result | Clarify before hand-in |
| Name | TegridyData |
