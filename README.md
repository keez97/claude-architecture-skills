# Claude Architecture Skills

Three Claude Code skills for working on the architecture of a codebase,
shipped as one plugin.

| Skill | Use it to | Writes |
|---|---|---|
| `architecture-review` | Find out whether a codebase or a proposed design is structured well for what the project needs | A report in the conversation; `docs/architecture/principles.md` |
| `describe-design` | Document how an existing system is built, with diagrams | `docs/architecture/ARCHITECTURE.md` |
| `architecture-workflow` | Fix review findings one at a time, each proven by tests and committed on its own | Commits on a work branch |

They work on any stack. Each can be used alone; `architecture-workflow` runs
a review first when there isn't one.

## Install

```
/plugin marketplace add keez97/claude-architecture-skills
/plugin install architecture-skills@claude-architecture-skills
```

On Claude Code 2.1.275 or later this also works in one step:

```
/plugin install architecture-skills --marketplace keez97/claude-architecture-skills
```

To use a single skill without the plugin, copy its folder from `skills/` into
`~/.claude/skills/`.

## How a review works

`architecture-review` judges a system against that project's own needs, not
against generic best practice.

1. **Scope and depth.** It measures the codebase. Up to about 15,000 lines it
   reads everything itself; above that it runs four reviewers in parallel.
2. **Map.** Components, dependencies, data stores and who writes to them,
   critical flows, and the change history from `git log`: hotspots, files
   that keep changing together, large files nobody touches.
3. **Principles.** It works out what matters for this project from three
   sources: what people have written down (Claude memory, `CLAUDE.md`,
   decision records), what the code and history show, and a few questions to
   you. Questions are asked only when the repo can't answer them and the
   answer would change a finding. The result is saved to
   `docs/architecture/principles.md` so the next review, and your teammates,
   start from it.
4. **Evaluate** through four lenses: boundaries and dependencies, data and
   state, failure and operations, fit and evolution.
5. **Verify.** Every candidate finding gets a second look whose job is to
   refute it. Rejected findings are dropped.
6. **Report.** Three to seven ranked findings, each with file evidence, why
   it matters for this project, a recommendation with a first step, and what
   was not verified. Also: what not to change, and what is worth preserving.

It gives no scores, no time estimates and no figures it did not measure.

## Evaluation

The review skill is tested on four codebases and two smaller cases. Three of
the codebases are built for the purpose: each has structural problems planted
in it, decoys that look wrong but are right for that project, a planned git
history, and an answer key the model never sees. The fourth is a large
open-source project, judged by blind comparison.

Results below are for the current version of the skill. "Checks" are
pass/fail statements graded by a separate model. Each number is one run.

| Case | With the skill | Plain Claude | Cost with / without |
|---|---|---|---|
| Fieldwork: Python monolith, 14,000 lines (19 checks) | 19, 19, 19, 18 | 17, 16, 15, 16 | $5.28 / $4.45 |
| Shopfront: TypeScript services, 8,800 lines (18 checks) | 18, 16, 17, 17, 17 | 12, 11, 13, 13 | $3.69 / $2.11 |
| Rota: Next.js app, 12,800 lines, built as a held-out test (21 checks) | 21, 20, 20, 19 | 18, 19 | $5.98 / $3.82 |
| A design proposal with no code (11 checks) | 11, 11, 11, 11, 10 | 10, 9 | $1.09 / $0.63 |
| Asking questions before reviewing (6 checks) | 6, 6 | 3, 3 | $1.62 / $1.21 |
| Mealie: open source, 96,000 lines (blind comparison, out of 40) | 32 to 35 | 27 to 32 | $14.13 / $1.91 |

Runs from before the last revision are included where that revision did not
change the behaviour being checked; the benchmark notes say which.

What to take from this:

- Plain Claude already finds most planted problems. The skill's consistent
  gains are findings in the parts a quick read skips, file paths on every
  finding, noticing where documents and code disagree, and questions that
  are tied to the code.
- The skill was revised against fieldwork and shopfront, so the margins there
  flatter it. Rota was built afterwards and is the fairer measure: about one
  and a half checks out of 21.
- No configuration ever recommended a change the decoys were set up to tempt,
  so the decoy checks do not separate them.
- On a large repository the skill costs about seven times as much as a plain
  review. The Mealie scores come from three blind comparisons by a single
  judge whose scores for the same review moved by up to five points.
- `describe-design` showed no measurable advantage over plain Claude on its
  one test (10 and 10 of 10 checks, against 10 and 9). It mainly fixes where
  the document goes and keeps it descriptive.
- `architecture-workflow` was compared once on a file-splitting task. Both
  produced a correct split; with the skill the work arrived on a branch as
  six passing commits with tests left in the repo, and took twice as long.

Full results, every review produced, and the notes on each round are in
`benchmarks/architecture-review/`. Open the `iteration-N-review.html` files in
a browser to read the reviews side by side.

## Repository layout

```
.claude-plugin/              plugin and marketplace manifests
skills/
  architecture-review/       SKILL.md, lens briefs, git_evidence.py
  describe-design/
  architecture-workflow/     SKILL.md and the protocol for moving code between files
evals/
  fixtures/                  the three seeded codebases, their answer keys and
                             the script that builds each one with its history
  architecture-review/       eval cases: prompt, scaffold script and checks for each
  describe-design/           eval case for describe-design
  architecture-workflow/     four small apps from the first version of this repo
  collect_runs.py            turns eval output into the benchmark layout
benchmarks/                  recorded results
tests/                       unit tests for the two scripts
```

## Running the tests and evals

Unit tests:

```bash
python3 -m unittest discover tests
```

One eval case, with and without the skill (needs the Claude Code CLI; each
run costs a few dollars):

```bash
claude plugin eval . --case rota-review --scaffold --allow-tools Bash Write Edit --keep-temp
```

`evals/fixtures/README.md` explains how the seeded codebases are made and the
rules a new one has to follow.

## What changed in version 2

Version 1 had seven skills: five reviewers for particular stacks (Python,
web frontends, AWS, microservices, general design), `describe-design`, and a
workflow that chained them through fixed phases with health scores. They were
written for earlier models and spent most of their length on instructions
the model no longer needs and on stack advice that dates quickly.

Version 2 replaces the five reviewers with one that asks the same questions
of any stack and takes its standards from the project. `describe-design` now
describes without recommending. `architecture-workflow` no longer
orchestrates other skills; it is a short procedure for making structural
changes safely. The earlier skills are in the git history.

## License

MIT
