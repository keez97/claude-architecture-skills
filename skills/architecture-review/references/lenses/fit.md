# Lens: fit and evolution

**Question to answer:** is the structure proportionate to what this project
needs, in both directions, and what would the changes it is likely to face
actually cost?

The other lenses look for things that are broken. This one asks whether the
whole is the right size and shape. A structure can be under-built for its
drivers or over-built for them, and over-building is as real a cost as the
other: every layer, service and abstraction is something to read, deploy and
keep consistent.

## Evidence to collect

1. **Signs of more structure than the project uses.**
   - interfaces or abstract classes with exactly one implementation and no
     test double
   - layers whose functions only pass calls through
   - separate services that the git evidence shows always change together, or
     that are always deployed together
   - configuration options and extension points that have only ever had one
     value
   - infrastructure sized or arranged for load nothing in the repo or the
     principles file points to

   Count them. One pass-through function is nothing; a whole layer of them is
   a finding.

2. **Signs of less structure than the drivers need.** Take each top driver
   from the principles file and ask what in the code upholds it. A driver with
   nothing behind it is the most important finding this lens can produce.

3. **Scenario walk.** Choose three to five scenarios from the bank below that
   match this project's top drivers. Rewrite each in the project's own terms,
   then walk the code: what would have to change, or what would happen? Report
   what the walk showed, including the walks that went fine.

4. **Direction of travel.** Where two ways of doing the same thing coexist,
   find which is newer (git history) and whether the move is still
   progressing. A migration stalled halfway carries the cost of both. Check
   the principles file for the intended target before recommending either.

5. **Consistency.** The same problem solved several different ways (error
   handling, data access, configuration, state management) costs every reader.
   Count the variants and note which one dominates.

## Scenario bank

Pick by driver; don't walk them all.

**Ease of change**
- Add a second provider for something that currently has one (payments, auth,
  storage, email).
- Add a field to a core entity and show it in the interface.
- Add a new kind of client (mobile app, public API, command line).
- Replace a framework or major dependency the project sits on.

**Reliability**
- The primary database is unavailable for five minutes.
- A third-party service times out on every call for an hour.
- A background worker crashes halfway through a job.
- The same request or message arrives twice.

**Growth**
- The largest tenant or dataset becomes ten times larger.
- Ten times as many concurrent users of the busiest flow.

**Operations**
- Roll back yesterday's deploy, which included a schema change.
- A new developer has to run the system locally on day one.
- Find out why one user's request failed last night.

**Security boundary**
- A client-side token or key is leaked.
- One tenant tries to read another tenant's data.

**Team**
- A second team takes over one part of the system.
- The person who knows the deployment leaves.

## What a good finding looks like here

Either: a driver, the scenario that tests it, and the specific place the walk
broke down. Or: a counted piece of structure, evidence that nothing varies
behind it, and what removing it would save.

## Don't report

- Patterns by name ("should use hexagonal architecture", "consider CQRS").
  Report the cost you found; let the recommendation be the smallest change
  that removes it.
- Scale concerns with no growth driver behind them.
- "Consider" anything. If the evidence doesn't support a recommendation, it
  isn't a finding yet.
