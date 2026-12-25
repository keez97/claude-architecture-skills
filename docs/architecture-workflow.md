# architecture-workflow

## What it does

Carries out structural changes to a codebase so that the system works after
every step and any step can be undone. It takes the findings of an
architecture review, fixes the ones you choose one at a time, proves each
with tests and a passing build, and commits each on its own.

Structural changes are the risky kind: they touch many files, break things
far from the edit, and leave a mess when abandoned halfway. This skill is the
discipline for doing them safely.

## When to use it

- You have review findings and want some of them fixed.
- You want the whole loop: "audit this codebase and fix what matters".
- You're making a specific structural change: splitting a large file, moving
  ownership of data from one module to another, untangling two modules that
  import each other.

For an ordinary feature or bug fix it is more process than you need.

## What to say

```
Fix F1 and F3 from the review.
```

```
Audit this codebase and fix the critical problems.
```

```
src/lib/api.ts mixes three domains in one file. Split it by domain. The app
has to keep working.
```

## What happens

1. **Agree what to fix.** If there's no review yet, it runs
   `architecture-review` first. Then it stops and you choose which findings
   to fix and in what order. It recommends an order; the choice is yours.
2. **Prove the starting point.** It works on a branch, checks the working
   tree is clean, and runs the build and the full test suite. If they fail
   before anything is changed, it tells you and agrees how to proceed.
3. **Fix one finding at a time:**
   - says what will change and what could break
   - writes tests that pin down current behaviour, if the code has none
   - writes a failing test for the fix, where the finding is about behaviour
   - makes the change in small steps, running the tests between them
   - runs the full build and test suite
   - commits, with the finding's id in the message
4. **Close out.** A final full run, then a report by finding: fixed, partly
   fixed or skipped, with what was not verified.

## When it asks first

Before changing anything whose effects reach beyond the code it can see:

- a public API or anything other systems call
- the database schema or stored data
- build, deployment or infrastructure configuration
- dependencies
- deleting files or features

It does not push or open a pull request unless you ask.

## If something breaks

When a step fails verification and the cause isn't clear and local, it goes
back to the last commit and takes a smaller step, instead of repairing
forward through several broken states.

## Moving code between files

Splitting a file is where structural work most often goes wrong, so it
follows a fixed protocol:

- move whole functions, classes and types, never ranges of lines
- write the new file and check it builds before removing anything from the
  original
- keep the old import path working by re-exporting, so no importer has to
  change in the same step
- move a few units per round; build, test and commit after each

It will also tell you when a large file is better left alone.

## What you get

A branch with one passing commit per finding (several for a large one), any
tests it wrote, and a report. From a test run that split a 480-line API
client by domain:

```
e844094 F1 (round 5/5): describe api.ts as the entry point and guard the layout
5eb14dc F1 (round 4/5): move the portfolio domain to src/lib/portfolio.ts
d201434 F1 (round 3/5): move the user domain to src/lib/user.ts
daa7a98 F1 (round 2/5): move the market data domain to src/lib/market.ts
38f2c03 F1 (round 1/5): move shared HTTP plumbing to src/lib/http.ts
9aa4aed F1: pin API client behaviour with characterization tests
```

## What the tests showed

One comparison so far, on the file-splitting task above. With and without
the skill, the resulting code was equally correct. With the skill the work
arrived on a branch as six commits that each pass, with 35 tests left in the
repository. Without it, the changes were left uncommitted on the main branch
with no tests added. The skill's run took about twice as long.

Not yet tested: changes to a schema or public API, a project whose build is
already broken, and the full review-then-fix loop.
