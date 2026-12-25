# Lens: failure and operations

**Question to answer:** what happens when a part of the system fails or slows
down, and can the team deploy, roll back and see what the system is doing?

This lens covers runtime behaviour and everything around the code:
configuration, deployment, infrastructure-as-code. Judge against the
project's drivers. A weekend project and a payments system need different
answers, and the principles file says which this is.

## Evidence to collect

1. **Call-site table.** For every external dependency and every call between
   components in the map, read the call sites and record: is there a timeout,
   is there a retry, and what does the caller do when the call fails? Client
   libraries and shared wrappers often set these in one place, so look there
   before recording "none".

2. **Failure walk.** For each dependency, walk "it is down" and "it is slow"
   through the critical flows in the map. Which user-visible operations stop?
   Does anything unrelated stop with them?

3. **Work that must not be lost.** Payments, emails, jobs, webhooks. Find what
   guarantees each one completes: a queue, a retry, a persisted status, a
   sweep job. Fire-and-forget on something a driver cares about is a finding.

4. **Configuration and secrets.** Where do they come from, how do environments
   differ, and are any secrets committed in code, infrastructure files or
   state?

5. **Deploy and rollback.** Read the CI and deployment configuration. How
   does a change reach production, and how would yesterday's deploy be undone?
   Where do schema migrations sit relative to that?

6. **Seeing failures.** At the boundaries of the critical flows, is there
   anything (logs, metrics, alerts) that would tell someone a flow is failing?
   Judge presence at the points that matter, not completeness.

7. **Infrastructure-as-code**, when present:
   - where state lives and whether concurrent applies are prevented
   - how much one apply can change (everything in one root, or separated)
   - which data stores and services are reachable from the public network
   - whether one identity or role covers everything
   - what exists only outside the code

## Version-sensitive claims

Infrastructure tools, cloud services and prices change often. Before saying
something is deprecated, unsupported, the default, or costs a given amount,
check the provider or tool version the project pins and current
documentation. Report a cost only when the structure drives it (for example
always-on capacity for a workload that runs minutes a day) and you have looked
the price up now; say where the figure came from.

## What a good finding looks like here

It names a dependency or operational step, shows the call site or
configuration, walks the concrete failure through to what the user or operator
experiences, and ties that to a driver.

## Don't report

- A list of every missing alarm, dashboard or runbook.
- Missing redundancy (multi-zone, multi-region, replicas) unless a driver
  calls for the availability it would buy.
- Resilience patterns by name. "Add a circuit breaker" is not a finding;
  "checkout hangs for the client's full timeout when inventory is slow,
  because the call at X has no timeout" is.
