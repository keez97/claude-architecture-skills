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

## Using them

Ask in plain language; the skills trigger from the request.

```
Review the architecture of this repo. We're two developers and December is
our peak; what's most likely to hurt us?
```

```
Document this system's architecture for the engineers joining next month.
```

```
Fix F1 and F3 from the review.
```

Each skill has a guide with example prompts, what happens, what you get, and
what it costs:

- [architecture-review](docs/architecture-review.md)
- [describe-design](docs/describe-design.md)
- [architecture-workflow](docs/architecture-workflow.md)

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

The review skill was run against plain Claude on four codebases.

Three were built for the test. Each has structural problems planted in it and
an answer key the model never sees. The score is how many of the key's checks
a review passes.

The fourth is Mealie, a real open-source project. Nothing is planted in it and
it has no answer key, so a judge scored the reviews out of 40 without knowing
which was which.

| Codebase | With the skill | Plain Claude |
|---|---|---|
| Fieldwork: built for the test, Python, 14,000 lines | 18.8 of 19 | 16 of 19 |
| Shopfront: built for the test, TypeScript, 8,800 lines | 17 of 18 | 12.3 of 18 |
| Rota: built for the test, Next.js, 12,800 lines | 20 of 21 | 18.5 of 21 |
| Mealie: real project, 96,000 lines | 32 to 35 of 40 | 27 to 32 of 40 |

Scores for the three built codebases are averages over two to five runs. Rota
is the fairest measure, because it was built after the skill was last revised.
A review with the skill costs 1.2 to 1.8 times as much on the three built
codebases and about seven times as much on Mealie.

`describe-design` and `architecture-workflow` were each tested once and scored
the same as plain Claude. What they change is where the work lands: a document
in a fixed place, and a branch of small tested commits.

Every run and review is in `benchmarks/`.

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
  architecture-workflow/     small sample apps for trying the workflow on
  collect_runs.py            turns eval output into the benchmark layout
benchmarks/                  recorded results
docs/                        a guide to each skill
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

## License

MIT
