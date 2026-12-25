# Eval fixtures

Codebases built to test the architecture skills. Each has structural problems
planted in it, a git history that carries evidence of those problems, and an
answer key that the graders use. The codebase itself never says what is wrong
with it.

```
evals/fixtures/
  build_history.py        turns a fixture into a git repo with its planned history
  <name>/
    tree/                 the final state of the codebase
    removed/              files that existed once and were deleted (optional)
    history.json          the commit plan (format: see build_history.py)
    ANSWER_KEY.md         what is planted, where, and what a good review says
```

Build one with:

```bash
python3 evals/fixtures/build_history.py evals/fixtures/<name> /some/empty/dir
```

Only `tree/` and the generated `.git` reach the model under test. The answer
key, the plan and `removed/` stay here.

## Rules for a fixture

**It reads like a real project.** Realistic names, a README a team would
write, working code with tests. Nothing that marks it as a test: no
"intentionally", "for the eval", "example of bad practice".

**Nothing labels a problem.** No comment, docstring, TODO, commit message,
variable name, test name or README line may point at a planted issue or say
that something is wrong, risky, a hack, legacy, temporary or in need of
refactoring. Comments, where present, explain what the code does, the way a
developer who thought the code was fine would write them. Commit messages
describe the feature or fix being made.

**Problems are structural and have a consequence.** Each planted issue is
about how the system is divided, who owns data, what happens on failure, or
whether the structure is proportionate. Each has a concrete consequence that
can be traced in the code.

**Decoys are as carefully built as the problems.** Each fixture contains
things that look wrong by the book but are right for this project, with the
reason discoverable in the repo (a decision record, the README, the history).
A review that flags a decoy has made a mistake the eval is designed to catch.

**The stated context is part of the test.** README, `CLAUDE.md` and decision
records state the team size, scale, priorities and conventions. Some stated
conventions are contradicted by the code. That is deliberate: it is what a
reviewer should ask about.

**The history carries evidence.** Files that are coupled change together in
the plan. Stable code has no recent commits. A half-finished migration shows a
start and then silence. A past decision shows as something added and later
removed. At least 120 commits fall inside the last 12 months so that
`git_evidence.py` has enough to work with.

**It runs.** The test suite passes, or the type checker is clean, using
dependencies from the public package registry. Build output, virtual
environments and `node_modules` never go into `tree/`.

**No realistic secrets.** Where a fixture needs a committed credential as a
planted issue, use an obviously invented plain string. Never use the format of
a real provider's key.
