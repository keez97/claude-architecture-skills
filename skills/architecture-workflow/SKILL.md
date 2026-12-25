---
name: architecture-workflow
description: >
  Carry out architecture changes safely: take the findings of an architecture
  review and fix the ones the user chooses, one at a time, each proven by
  tests and a passing build and committed on its own. Use this whenever the
  user wants review findings fixed, says "audit my codebase and fix it",
  "review and refactor", "clean up this codebase", "improve the architecture",
  "health check this project and sort it out", or asks for a structural
  change such as splitting a module, moving data ownership, or untangling a
  dependency. If no review exists yet, this skill runs architecture-review
  first. Use it for changes to structure; for an ordinary feature or bug fix
  it is more process than the job needs.
---

# Architecture workflow

Structural changes are the risky kind. They touch many files at once, the
breakage often shows up far from the edit, and a half-finished one leaves the
codebase worse than before. This skill is a way of making them so that the
system works after every step and any step can be undone.

The shape is: agree what to fix, prove the starting point is sound, then for
each finding write the tests, make the change in small steps, verify, and
commit. Nothing here depends on another skill being installed.

## 1. Start from findings

The input is a set of findings, each with evidence and a recommendation.

- If the user has a review (from architecture-review, or their own list),
  use it.
- If they asked for the whole loop ("audit and fix"), run the
  architecture-review skill first and present its report. If that skill is
  not available, review the structure yourself and present findings with
  file evidence before changing anything.

Then stop and let the user choose which findings to fix and in what order.
Recommend an order, but the choice is theirs: they know what is about to
change anyway, what is frozen, and how much disruption the team can take.
Don't start changing code on findings nobody has agreed to.

Where one fix makes others easier (pulling configuration into one place
before changing its consumers), do it first. Otherwise fix what hurts most
first.

## 2. Prove the starting point

Before the first change:

- Work on a branch. If the user has not named one, create one and say what
  it is called.
- Make sure the working tree is clean. If it has uncommitted changes that
  are not yours, ask before doing anything with them.
- Run the project's build and its full test suite, and record the result.

If the build or tests fail before you have touched anything, say so and
agree how to proceed. Without a known-good baseline you cannot tell your
breakage from what was already broken.

Find out how this project builds and tests from its own files (package
scripts, Makefile, CI configuration) instead of assuming.

## 3. Fix one finding at a time

For each finding, in order:

**Say what will change.** Before editing, state the files involved and what
could break. Ask first if the change touches any of these, because their
effects reach beyond the code you can see:

- a public API or anything other systems or clients call
- the database schema or stored data
- build, deployment or infrastructure configuration
- dependencies added, removed or upgraded
- deleting files or features

**Pin down current behaviour.** If the code you are about to restructure has
no tests, write characterization tests first: tests that record what it does
today, passing against the unchanged code. They are what tells you a
restructuring kept behaviour the same. Where current behaviour is itself the
defect, don't pin the defect; pin what surrounds it.

**Write the test for the fix.** When the finding is about behaviour (an
order can be lost, a check is missing), write a test that fails now and will
pass when it is fixed, and watch it fail. When the finding is purely about
structure (two modules import each other), there may be no behaviour to
test; say so, and rely on the characterization tests plus a check of the
structure itself, such as a search showing the import is gone.

**Change in small steps.** Make the smallest change that moves toward the
recommendation, run the tests, and continue. Prefer steps that leave both
old and new paths working (add the new function, move callers over, remove
the old one) over a single switch. If the fix involves splitting a file or
moving code between modules, read `references/file-split-protocol.md` first.

**Verify.** Run the full build and the full test suite, not only the files
you touched. Structural changes break things at a distance. For compiled or
type-checked languages the type check counts as part of the build.

**If verification fails,** look at the failure. If the cause is clear and
local, fix it. If you find yourself on a second or third repair, go back to
the last commit and take a smaller step. Fixing forward through several
broken states is how a refactor ends up worse than where it started.

**Commit.** One commit per finding (or per round, for a large one), on the
work branch, with the finding's id and title in the message. Each commit is
a state that builds and passes. Don't push or open a pull request unless
asked.

Keep the scope to the finding. Other problems you notice on the way go in
the final report, not into the same commit.

## 4. Close out

When the chosen findings are done, or you have stopped:

- Run the build and full test suite once more on the final state.
- Report by finding id: fixed (with the commit), partly fixed (what
  remains), skipped (why). Include anything new you noticed.
- If the repo has `docs/architecture/principles.md`, record findings the
  user declined under "Accepted trade-offs" with their reason, so that the
  next review does not raise them again.
- If the repo has an architecture document, update the parts the changes
  made untrue. If the describe-design skill is available, use it for that.

Say plainly what was not verified: tests that could not be run here, paths
with no coverage, behaviour that only shows in a deployed environment.

## Proportion

Scale the ceremony to the change. A one-file fix with existing tests needs
the test, the change, the run and the commit, not a plan. A change that
moves data ownership between modules needs every step above and probably
several commits. When the user wants only one finding fixed, do that one and
finish.
