---
name: describe-design
description: >
  Document how an existing codebase is actually built: its components, what
  depends on what, where data lives, how requests and jobs flow, and how it is
  deployed, with Mermaid diagrams (context, container, sequence, ER,
  deployment). Use this whenever the user asks to document a codebase, explain
  how a system works, draw architecture or C4 diagrams, write onboarding or
  handover documentation, map dependencies, or says something like "how does
  this work", "describe the design", "document this for the team" or "I
  inherited this codebase". This skill describes what exists. For a judgement
  on whether the structure is good, or what to change, use
  architecture-review.
---

# Describe design

Produce documentation that lets someone who has never seen this codebase
build a correct mental model of it: what the parts are, how they depend on
each other, where the data lives, and what happens on the paths that matter.

This skill describes; it does not judge. Coupling, shared data and odd
structure are recorded as facts ("orders writes the inventory tables
directly"), because a reader needs to know them. Whether they are problems,
and what to do about them, is the job of architecture-review. Keeping the two
apart is what makes the document trustworthy: a description people agree with
can be reused by everyone, including the next review.

Three rules:

- **Read the code; don't infer from names.** Every statement about structure
  cites a path the reader can open. A directory called `services/` says
  nothing about what is in it.
- **Describe what is, including what is inconsistent.** If two modules do the
  same job in different ways, say so. If the README claims something the code
  does not do, record both.
- **No invented numbers.** State sizes, counts and limits only when they are
  in the repository or you counted them. Don't estimate latency, load or cost
  from reading code.

## What to establish

Read enough to answer each of these from the code, not from the README:

- **Components**: the units that are built and deployed, and the main modules
  inside each.
- **Dependencies**: which component calls or imports which, from actual
  imports and calls. Note cycles and anything that reaches across a boundary
  the layout suggests.
- **Data**: every data store, what is in it, and which component writes to
  it. For each important entity, where its authoritative copy lives.
- **Entry points**: HTTP routes, queue consumers, scheduled jobs, CLIs.
- **External systems**: what is called, for what, and what happens in the
  code when the call fails.
- **Critical flows**: two or three paths that matter most to the system's
  purpose, traced end to end through real files, including the failure path.
- **Deployment and change**: how it is built, configured, released and
  observed, from the pipeline and infrastructure files.

How you get there depends on the codebase. Manifests and build files show
what is deployed; entry points and their imports show the real dependency
graph; schema and migration files show the data. For a small repo read all of
it. For a large one, read the entry points, the data layer and the traced
flows in full, and sample the rest.

### Change history

Git history shows structure the file tree cannot: which parts change
together, which files everything else depends on in practice, and which code
is settled. If the architecture-review skill is installed next to this one,
run its script:

```bash
python3 <architecture-review-skill-dir>/scripts/git_evidence.py <repo>
```

Otherwise read `git log --stat` for the last year yourself. Use it to decide
what deserves a deep-dive (the files that change most), and record recurring
co-change between modules as a fact about how the system behaves.

## Deciding what goes in

Not every code path is architecture. Put in:

- the flows a user or operator would name when asked what the system does
- integration points, where this system depends on another
- how data moves, where there is more than one copy of something, and which
  copy wins
- the conventions a newcomer must follow to add a feature in the right place

Leave out helpers, individual handlers that follow a pattern already shown
once, and history that no longer affects the code.

The test of a description is whether it explains the system or merely lists
it. "UserService calls UserRepository" lists. "All writes go through
repository classes except in `reports/`, which queries the database directly"
explains: it tells the reader the rule and the exception.

Things worth stating when the code shows them:

- **Coupling**: what calls what synchronously, what shares a table, what has
  many dependents. "If inventory is down, checkout fails, because
  `checkout.ts` awaits it with no fallback."
- **Sources of truth**: for each important entity, which store and which
  component own it, and where copies are kept.
- **Failure behaviour**: what is retried, what has a timeout, what is left
  half-done if a step fails.
- **Decisions visible in the code or its records**: "one database shared by
  all services (ADR-3 gives cost as the reason)". Report the stated reason;
  don't supply one.
- **Unknowns**: what the repository does not show (other repos, the running
  environment). Mark them instead of filling the gap with a guess.

## Diagrams

Use Mermaid, which renders in GitHub and most editors. Draw a diagram when it
answers a question faster than a paragraph does:

| Diagram | Answers | Draw it when |
|---|---|---|
| Context | What does this system talk to? | Always |
| Container | What runs, and what stores data? | More than one deployable or data store |
| Sequence | What happens during this flow? | One per critical flow |
| Entity-relationship | How is the data shaped? | There is a relational schema worth showing |
| Deployment | Where does it run? | Infrastructure is in the repo |

A diagram is done when:

- it answers one question; a second question is a second diagram
- it stays at one level: deployables in a container diagram, modules in a
  component diagram, never classes mixed with services
- every arrow is labelled with what flows along it
- it fits on a screen; past about fifteen boxes, split it or drop detail
- every box corresponds to something you can point to in the repo

Leave a box marked "not in this repository" when that is the truth. Don't
invent internal structure to make a diagram look complete.

## Output

By default write one file, `docs/architecture/ARCHITECTURE.md`, and tell the
user where it is. If the repo already has an architecture document, update it
in place and say what changed. One file is easier to keep current than a set,
and architecture-review reads this path. Split into several files only when
the user asks or the system is large enough that one file stops being
readable.

Shape it to the system; a typical order:

1. **Purpose**: what the system is for and who uses it, in a few lines.
2. **Context** diagram, with the external systems.
3. **Components**: container diagram, then a short paragraph per component
   saying what it is responsible for and where it lives.
4. **Data**: stores, owners, the ER diagram if useful, and where copies
   exist.
5. **Key flows**: a sequence diagram and a numbered trace with file paths for
   each, including what happens on failure.
6. **Deployment and operations**: how it is built, released, configured and
   observed.
7. **Conventions**: where things go and the rules the code follows, with the
   exceptions.
8. **Unknowns and inconsistencies**: what the repo doesn't show, and where
   documents and code disagree.

If the user asked for something narrower (one diagram, one flow, an
onboarding guide), produce that and skip the rest. An onboarding guide is the
same material ordered for a newcomer: how to run it, what to read first, how
to trace one request, where a new feature goes.

Before finishing, reopen the paths cited for the claims a reader is most
likely to act on (the flows and the data ownership) and check that the
document still matches the code.
