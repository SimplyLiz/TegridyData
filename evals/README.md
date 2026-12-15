# Test cases

60 cases according to section 8 of the plan: 40 for development, 20 held out.

| Path | Content |
|---|---|
| `documents/<familie>/` | Documents of the development cases |
| `cases/<familie>.json` | Document list and cases of a family, format in `schema.ts` |
| `holdout/` | The same for the 20 held-out cases |
| `diff/` | 6 document pairs for the knowledge diff, see below |

`node evals/check.ts dev` or `holdout` checks one part. `pnpm test` checks both and that they have nothing in common.

## Do not open the holdout
`holdout/` is neither read nor searched during development and is evaluated only once at the end. The check therefore names only IDs and paths, never contents. `.ignore` excludes the folder from searches with `rg`.

## Rules
- A case runs against **all** documents of its part, except those named under `deselected`. Documents of different families must therefore not contradict each other unintentionally.
- Quotes are verbatim and unambiguous in the document. The code computes character positions from them. Do not reformat documents after creating them.
- `facts` are the parts of the answer that code checks: every group must occur, one spelling per group is enough.
- Newer does not mean valid: `löst-ab` (supersedes) needs a verbatim piece of evidence (`proof`), otherwise it is `widerspricht` (contradicts).
- `unklar` (unclear) is used only where the text itself hints at different scopes. A mere guess stays `widerspricht`.

## Document pairs for the knowledge diff
Separate from the 60 cases: the pairs are not in `documents/`, no case runs against them. `diff/documents/<paar>/` contains `alt` (old) and `neu` (new), `diff/pairs/<paar>.json` the expected changes (format in `diff/schema.ts`). Check with `node evals/check.ts diff` or `pnpm test`.

- `changes` is complete: every further entry in the diff is wrong. For `layout` and `tippfehler` (typo) the list is empty.
- `unchanged` names apparent changes that suggest themselves and must not be reported, with the reason. The date of the version (`dokumentstand`) is not a change in knowledge either.
- `scope` is set for changes whose wording stays the same and whose heading changes the scope.
- For `inhalt` (content), the check reports every deviating sentence, or one moved to a different section, that has no entry, giving only its number.

## Novara demo suite
The coherent flow across eleven documents is in `demo/novara`, procedure and status in `docs/user/novara.md`. It is not one of the 60 cases: it is known during development and shows whether the flow works, not how well the app does on unknown documents. Nothing from it goes into prompts either.
