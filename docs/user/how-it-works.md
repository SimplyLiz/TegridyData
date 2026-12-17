# How it works

[← README](../../README.md)

## From document to index
1. **Store.** The original stays unchanged. A new version is added alongside it and does not overwrite it.
2. **Read.** TegridyData extracts the text and records where it came from, including page and coordinates for PDFs. PDF and DOCX files are read in a separate process, so a problematic file cannot block or crash the server.
3. **Split.** The text is divided into passages at paragraph breaks, usually up to 800 characters. Each passage knows the headings above it.
4. **Index.** Each passage gets a vector that represents its meaning and an entry in the keyword index.

## From question to answer
1. **Understand the question.** Using the chat history, "And in Linz?" becomes a self-contained search query. If that fails, TegridyData searches with the original question.
2. **Search.** The 10 best matches by meaning are always kept. Up to 3 keyword matches are added, plus the section itself if the question names a section number.
3. **Write.** The model receives only these passages. It is told to cite every statement, point out conflicts and not guess when information is missing.
4. **Check.** Code looks up every quote in the original. Anything that doesn't match is not shown as a citation.

### Why keyword search only adds results
The usual approach is to merge both result lists with equal weight. On our cases this made things worse: the first 10 passages contained 68 instead of 75 of the 76 pieces of evidence. So keywords only add what the search by meaning misses, such as "number 4.1.3". [Decision record](../decisions/0002-keyword-search.md)

### When something fails

| Failure | Behaviour |
|---|---|
| One search method | Answer with a note that the search was incomplete |
| Both search methods | Error message, not "nothing found" |
| Server stops during an import | Import resumes after the restart |
| Server stops during an answer | Answer is saved as interrupted |

## Conflicts and changes
This part runs after the import, with the language model chosen for the knowledge layer (see [Setup](setup.md)). With a local model it starts by itself; with Claude only when you start it per document.

1. **Extract statements.** Subject, attribute, value, scope and period, each with a verbatim quote.
2. **Compare.** Each statement is compared with at most 10 candidates from other documents. The model classifies a pair as same, compatible, contradicting, superseding or unclear. A second check looks at every contradiction and supersession again.
3. **Compute the state.** A pure function derives from relations, ticked sources and user decisions whether a statement applies, is disputed or superseded. Nothing is stored as a fixed verdict.

| Situation | Result |
|---|---|
| Two decisions state different prices, neither refers to the other | conflict open |
| €49 for new customers, €62 standard price | no conflict, different scope |
| A clarification explicitly revokes the old decision | conflict resolved, old decision superseded |
| The clarification is unticked | conflict open again |
| Only a hint at a compatible reading, no passage that settles it | to be clarified |
| The user gives one statement precedence or discards the conflict | decided, can be revoked |

After each import, the **knowledge diff** shows what is new, changed, confirmed, removed or disputed. Running headers and footers are ignored, so a layout-only revision leaves it empty.

Answers receive the conflict state of the passages they use, so an answer can point out an open conflict instead of picking one value. Known limits: the app still reports some false conflicts, and a pair that is not among the 10 candidates is never compared ([report](../checks/2026-12-17-night-run.md)).
