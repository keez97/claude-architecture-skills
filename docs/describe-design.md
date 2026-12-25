# describe-design

## What it does

Reads an existing codebase and writes down how it is built: the components,
what depends on what, where the data lives, what happens on the paths that
matter, and how it is deployed. Diagrams are in Mermaid, which renders in
GitHub and most editors.

It describes and does not judge. Coupling and odd structure are recorded as
facts ("orders writes the inventory tables directly"), not as problems to
fix. That keeps the document something everyone can agree on and reuse. For
an opinion on whether the structure is good, use `architecture-review`.

## When to use it

- New people are joining and nothing is written down.
- You've inherited a system and need a map before changing it.
- You need diagrams for a handover, an audit or a design discussion.
- Before an architecture review, so the review starts from an agreed picture.

## What to say

```
Two engineers join next month. Document this system's architecture for them.
```

```
Draw a sequence diagram of what happens when an order is placed, including
what happens if the payment fails.
```

```
I inherited this repo. How does it work?
```

Ask for something narrower (one diagram, one flow, an onboarding guide) and
it produces only that.

## What happens

It reads the code, not the README, to establish:

- the units that are built and deployed, and the main modules in each
- which component calls or imports which
- every data store and which component writes to it
- entry points: routes, queue consumers, scheduled jobs
- external systems and what the code does when they fail
- two or three critical flows, traced through real files
- how the system is built, released and configured

Where the `architecture-review` skill is installed alongside, it also reads
the git history to see which parts change together and which files matter
most in practice.

## What you get

One file, `docs/architecture/ARCHITECTURE.md`. If the repo already has an
architecture document, it updates that one and says what changed. A typical
document has:

1. **Purpose**: what the system is for.
2. **Context** diagram with the external systems.
3. **Components**: a container diagram and a paragraph per component.
4. **Data**: stores, owners, an entity-relationship diagram where useful.
5. **Key flows**: a sequence diagram and a numbered trace with file paths,
   including the failure path.
6. **Deployment and operations**.
7. **Conventions**: where things go and the rules the code follows, with the
   exceptions.
8. **Unknowns and inconsistencies**: what the repo doesn't show, and where
   documents and code disagree.

Rules it holds to:

- Every statement about structure cites a path you can open.
- Inconsistencies are written down, including where the README or a decision
  record says one thing and the code does another.
- No performance, load or cost figures unless they are in the repository.
- A box in a diagram corresponds to something in the repo. Missing pieces are
  marked "not in this repository", not filled in by guessing.

## Cost and time

On a 14,000-line codebase in testing: about 6 minutes and $4 to $5.

## What the tests showed

On its one test, this skill showed no measurable advantage over asking plain
Claude to document the same codebase: both produced documents with the right
diagrams, the right facts and file paths. What the skill adds is consistency:
the document goes where `architecture-review` looks for it, and it stays
descriptive. One of the two documents written without the skill included a
list of recommended changes.
