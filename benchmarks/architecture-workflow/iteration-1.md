# architecture-workflow: first test of the rewritten skill

One task, run once with the skill and once without, each by a separate agent
with a real shell. This is a single comparison, not a benchmark.

**Task.** In `evals/architecture-workflow/monolithic_ts_app`, split
`src/lib/api.ts` (480 lines mixing market data, portfolio and user settings)
by domain, keeping the app working. Nobody was available to answer questions.
The app has a type check and no test suite; its `npm run build` fails before
any change because the app has no `index.html`.

**Result.** Both produced a correct split into the same four modules, moved
code verbatim, kept every importer working, and passed the type check. Both
compared old and new behaviour against a stubbed backend and rendered the app
in a headless browser before and after.

| | With the skill | Without |
|---|---|---|
| Type check after the change | passes | passes |
| Work branch | `refactor/f1-split-api-by-domain` | none; changes on `master` |
| Commits | 6, one per round, each passing | none; left uncommitted |
| Tests left in the repo | 35 (33 pin behaviour, 2 guard the layout), `npm test` | none; the comparison script was kept outside the repo |
| Original entry point | kept as a 40-line re-export | replaced by `api/index.ts` at the same import path |
| Reported the failing baseline build | yes | yes |
| Time | about 8 minutes | about 3.5 minutes |

**Reading.** The code change is equally good either way. What the skill
added is the part that makes the change reviewable and reversible: a branch,
small commits that each pass, and tests that stay behind. It took more than
twice as long.

**Not tested.** A change that touches a schema or public API (where the
skill says to ask first), a project whose baseline is broken in a way that
blocks the work, and the full review-then-fix loop.
