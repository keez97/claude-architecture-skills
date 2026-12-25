# Lens: data and state

**Question to answer:** does every piece of data have one clear owner, and do
operations that change more than one thing hold together when a step fails?

Data problems are the most expensive structural problems to fix later,
because the data outlives the code. Spend the effort to trace actual writes;
don't infer ownership from where a model class happens to be defined.

## Evidence to collect

1. **Store inventory.** List every place state lives: databases, caches,
   queues, files and object storage, browser or client-side stores, and
   infrastructure state. For each main entity, search for every place it is
   written, and note which component does the writing. More than one writer
   for the same data is a question to follow up, not automatically a problem.

2. **Truth and copies.** For each cache, denormalised column, derived table or
   client-side copy of server data, find what the source of truth is and how
   the copy is refreshed or invalidated. A copy with no invalidation path is
   worth reporting when staleness would hurt a driver.

3. **Multi-step writes.** Find operations that make more than one write, or a
   write plus an external call (payment, email, another service, a queue).
   Read the code and answer: if the second step fails, what state is left?
   Is there a transaction, an idempotency key, a retry, a compensating action,
   a reconciliation job? Search before concluding there is none.

4. **Schema change.** Are there migrations? Can they be rolled back? Are they
   tied to the deploy in a way that makes rollback of the code unsafe?

5. **Data crossing boundaries.** Do storage models double as the external API
   contract, so that a schema change is an API change? Do components read each
   other's tables directly?

6. **Access shape.** Where a request loops over a collection and queries
   inside the loop, state the query count as a function of collection size
   (for example "1 + N + N×M"). That is computed from the code and is fair to
   report. A response time is not.

## What a good finding looks like here

It names the data, shows the competing writers or the unprotected sequence
with file and line, walks through the specific failure that leaves bad state,
and says which driver that hurts.

## Don't report

- Single query optimisations with no structural cause (a missing index, a
  `SELECT *`). One line under "Noticed in passing" at most.
- "No repository layer" or similar as a finding in itself. Report it only if
  the principles file calls for one, or if scattered access causes a concrete
  problem you can show.
- Absence of something the project's scale doesn't call for (read replicas,
  sharding, event sourcing).
