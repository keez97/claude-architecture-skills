# architecture-review

## What it does

Reviews the structure of a codebase, or of a design that hasn't been built
yet, and tells you whether it fits what the project has to do. You get a
short list of ranked findings, each backed by files you can open, with a
recommendation and a first step.

It judges against your project, not against a rulebook. A shared database is
a problem for one team and the right call for another; the review first works
out which you are.

## When to use it

- Before a busy period, a growth step or a new team member: "is this going to
  hurt us?"
- When you've inherited a codebase and need to know where the risks are.
- When someone has written a design proposal and you have to say yes or no.
- When changes keep touching the same files and you want to know why.

Use something else for line-level bugs and security scanning (code review or
security review), and for documentation without judgement (`describe-design`).

## What to say

```
Review the architecture of this repo. We're two developers and December is
our peak; what's most likely to hurt us?
```

```
I have to sign off on docs/proposals/notifications.md this week. Review the
architecture it proposes and tell me what you'd do.
```

```
Review the architecture of the payments module only. Ask me what you need to
know first.
```

Say who you are and what you're worried about if you can. Say "quick look" or
"go deep" to override the depth it would pick from the size of the codebase.

## What happens

1. **Scope and depth.** It measures the code. Up to about 15,000 lines it
   reads every source file itself. Above that it runs four reviewers in
   parallel and two more to check their findings, which costs several times
   as much.
2. **Map.** Components, dependencies, data stores and who writes to them, and
   two or three critical flows. It also reads a year of git history for
   hotspots, files that keep changing together, and large files nobody
   touches.
3. **Principles.** It works out what matters for this project (see below) and
   may ask you up to five questions.
4. **Evaluate** through four lenses: boundaries and dependencies, data and
   state, failure and operations, fit and evolution.
5. **Verify.** Each candidate finding is rechecked with the aim of refuting
   it. Findings that don't survive are dropped.
6. **Report**, in the conversation.

## The questions it asks

Only questions the repository can't answer and whose answer would change a
finding. Each asks for one decision, is tied to specific code, and comes with
the assumption it will use if you skip it. From a real run:

> **1. Is the three-service split still the goal, or is it open to change?**
> `docs/architecture.md` says no service touches another's tables and that
> services talk only over HTTP. But `services/orders/src/stock.ts:35-58` has
> updated `inventory_items` and inserted into `stock_movements` directly
> since October 2025. Orders and inventory changed together in 32 commits.
> - (a) The split is the goal: orders should go back to using inventory's API.
> - (b) The split is open: merging is acceptable if it is the better fit.
> - (c) Keep three deployables but accept the shared database as it is.
>
> *Assumption if unanswered: (b).*

If nobody is around, it proceeds on its assumptions and lists them at the top
of the report.

## The principles file

The review saves what it learned about your project to
`docs/architecture/principles.md`: context, drivers in order of importance,
the rules the code follows, trade-offs you've accepted, areas not worth
reviewing, and open questions. Every entry says where it came from: stated in
your documents, inferred from the code, or confirmed by you.

It builds this from three sources:

- what people have written down: Claude memory, `CLAUDE.md`, decision records
- what the code and its history show: the dominant pattern, migrations in
  progress, things that were removed
- your answers

The file is yours. Edit it, and the next review starts from your version.
When you dismiss a finding as intentional, the review records it under
"Accepted trade-offs" so it isn't raised again. The file is written but not
committed.

## What you get

A verdict in a few sentences, the basis it judged on, then findings like this
one (from a test run on a sample shop):

> **F1 · A declined or failed payment loses stock, and a retry can charge
> twice (confidence: high)**
>
> **Evidence**
> - `services/orders/src/routes/checkout.ts:96-112` saves a pending order,
>   takes stock, then charges the card, as three separate steps with no
>   transaction and nothing to undo them.
> - If the card is declined, the order stays `pending` and the stock stays
>   taken. Nothing sweeps old pending orders.
>
> **Why it matters**
> Drivers 1 and 2. Every declined card in December removes real stock from
> sale until staff notice and cancel the order by hand.
>
> **Recommendation**
> First step: put the order insert and a guarded decrement in one
> transaction. Then catch a failed charge, cancel the order and return the
> stock.
>
> **Cost / risk**
> `checkout.ts`, `stock.ts`, `db.ts`, one migration. It is the busiest file
> in the repo and has no tests on this path, so write those first.
>
> **Not verified**
> How the payment provider treats a repeated idempotency key.

After the findings:

- **Suggested order**: what to do first and why.
- **Deliberately not recommending**: things that look wrong by the book but
  are right for this project.
- **Worth preserving**: structures that work, so later changes don't break
  them.
- **Noticed in passing**: serious bugs or security problems seen on the way,
  one line each.
- **Not covered**: what the repository can't show.

A design document gets a shorter form: a plain answer on whether to go ahead,
the findings as short paragraphs, what to keep, and what the document leaves
unspecified.

It does not give scores, time estimates, or performance and cost figures it
has not measured.

## Cost and time

From the test runs in this repository:

| Codebase | Time | Cost |
|---|---|---|
| A one-page design proposal | about 2 minutes | about $1 |
| 9,000 to 14,000 lines | 4 to 7 minutes | $4 to $6 |
| 96,000 lines (parallel mode) | about 12 minutes | about $14 |

A plain review without the skill costs between 60 and 85 percent as much on
the smaller codebases and about a seventh as much on the large one.

## What the tests showed

See the README for the numbers. In short: plain Claude already finds most
structural problems in a codebase of this size. The skill's consistent gains
are findings in the parts a quick read skips, a file path on every finding,
noticing where your documents and your code disagree, and better questions.
On a codebase it was not developed against, that was worth about one and a
half checks out of 21.

## After the review

Ask it to fix findings and it hands over to `architecture-workflow`.
