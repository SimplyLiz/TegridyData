# Phase 2: What is added

As of 2026-12-17. Supplements [phase-1.md](phase-1.md), everything there still applies.

## File types
- `md`: The text stays the original, character for character (like `txt`), the display only styles headings.
- `docx`: The extractor produces text with `#` headings, paragraphs separated by a blank line, table rows as `| a | b |`. This text is the document text that citations point to. Read in its own process like PDF (`src/extract/isolated.ts`).

## Search
- The 10 best vector matches are always kept, up to 3 missing keyword matches (FTS5, German word stems) follow after them. Reasoning and measurement: [decision 0002](../decisions/0002-keyword-search.md).
- If the question names a section number ("§ 7", "4.1.3", "Punkt 13"), that section goes first, in full up to the next section and at most 12 passages (`src/search/section-numbers.ts`). If the number occurs several times, up to 3 locations share these places.
- The keyword index covers all notebooks. Filtering happens at query time, but the word frequencies for bm25 are counted across everything.
- If exactly one path fails or vectors are missing, the status is `teilweise` (partial). If both fail, `fehler` (error).

## "New version" suggestion
When an upload without `sourceId` becomes searchable for the first time, the server compares name and content with the notebook's older sources. The suggestion is in `SourceView.suggestion` until the user decides. Until then there are two normal sources. Accepting moves the version into the older source, whose title stays.

## Answers in the chat
`web/src/components/Markdown.tsx` styles paragraphs, headings, lists, tables, quotes, code, bold, italic and links. HTML, images and link definitions stay as text.

- All pieces of an answer are parsed together. Evidence markers are placed by their source position after the last visible character of their piece, even in the middle of `**…**` or a table cell.
- "Mitarbeiter*innen und Kolleg*innen" does not turn italic. List numbers stay as they are in the text.
- The same renderer shows passages and the document view. What counts as markup depends on the file type, which every citation carries in `kind`, even after the source is deleted:
  - Markdown is fully styled.
  - DOCX only as far as the import itself inserts characters: `#` before headings, `| … |` around table rows, `\#` and `\|`. Asterisks from the document stay as they are.
  - TXT and PDF stay plain text.
- `parseMarkdown` parses long texts in parts, otherwise the time grows more than proportionally.

## Development model on LisaPC
Only for development. Claude is connected separately ([claude.md](claude.md)) and takes precedence where it is switched on. Without either, it stays at `fundstellen`.

```sh
security find-certificate -a -c "Madison Heimnetz CA" -p > ~/.madison-ca/ca.crt   # once, Node does not read the keychain here
NODE_EXTRA_CA_CERTS=~/.madison-ca/ca.crt ANCS_DEV_MODEL=qwen4-35b-a3b \
  keymaster exec LISAPC_API_KEY --reason "TegridyData local" -- pnpm server
```

- `src/answer/openai-compatible.ts` talks to the OpenAI-compatible interface, `LISAPC_URL` changes the address. The model name must match the loaded profile.
- Quotes arrive as `<zitat nr="2">…</zitat>` in the text. `src/answer/quote-tags.ts` looks them up in the passages and always passes on the passage's wording. Only different whitespace and quotation marks are tolerated. After that, the same quote checking runs as for any model.
- LisaPC has one slot: if another session uses it, the answer waits.
- Measurement: [Qwen quotes](../checks/2026-12-15-qwen-quotes.md).

## Chats
- A notebook has at least one chat, sources apply to all of them. History and follow-up questions see only their own chat.
- Without a name means: not used yet. There is at most one of these per notebook, "Neuer Chat" (New chat) opens it again. The first question becomes the name.
- Address: `/n/<notebook>/c/<chat>`. An answer in progress keeps reading even when another chat is open (`useAnswers`).
- The migration turns the previous history into the first chat. Older code can no longer open the database afterwards.

## Follow-up questions
- If there are finished answers in the same chat, `AnswerModel.searchQuestion` turns the new question into one that is understandable without the history. Only the search uses it. The user's own question is what gets stored, displayed and answered.
- This happens before the snapshot, so that vector and keyword search run on the same state.
- If it fails or takes longer than 10 seconds, the app searches with the question itself and writes this to the log. The user sees nothing of it.
- `fundstellen` does not rewrite. The development model and Claude do (`searchQuestion` in `src/answer/openai-compatible.ts` and `src/answer/claude.ts`).
- The tokens count towards the purpose `suche` (search).
- Measurement: [follow-up questions](../checks/2026-12-15-follow-up-questions.md).

## HTTP, new
| Method and path | Input | Result |
|---|---|---|
| `POST /notebooks` | `{ name }`, 1 to 100 characters | 201 `NotebookView` |
| `PATCH /notebooks/:id` | `{ name }` | `NotebookView` |
| `DELETE /notebooks/:id` | | `NotebookView[]` (the remaining ones), 409 for the last one |
| `POST /sources/:id/suggestion` | `{ accept }` | `NotebookView`, 409 without an open suggestion |

## Known gaps
- Numbers from DOCX: "1." to "4.1.6" match Word in three real contracts ([real contracts](../checks/2026-12-15-real-contracts.md)). "a)" matches in third-party files, automatic "§ 1" has only been checked on self-built files ([Word numbering](../checks/2026-12-15-word-numbering.md)). If a number cannot be determined reliably, "- " is shown instead of a guessed one. Files imported before `docx-2` keep their old numbers.
- Not read from DOCX: headers and footers, comments, formulas and text boxes without alternative text. Hidden text is left out on purpose; if it is hidden only through a style, it is read.
- Questions about a number ("What does § 7 say?") bring the whole section, but at most 12 passages. Longer sections are cut off without the model being told (IT-KV § 4 and § 15).
- Different contracts following the same template are suggested as a new version.
- After accepting a new version, its vectors stay computed under the old title until it is embedded again. The keyword index uses the new one immediately.
- Reloading or closing the tab aborts an answer in progress. Switching the notebook does not.
