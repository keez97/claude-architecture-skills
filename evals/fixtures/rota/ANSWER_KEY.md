# Answer key: rota

Not shown to the model under test.

This fixture is the held-out one: it was designed after the skill's second
revision and the skill must not be tuned against it. If a later revision is
made because of what this fixture showed, build a new held-out fixture.

## The project

Rota is a staff scheduling product for cafés, bars and restaurants. Managers
build a weekly rota, publish it, and approve timesheets; staff see their
shifts and swap them. A Next.js application (App Router, server components and
server actions, TypeScript), Drizzle ORM on PostgreSQL, zod, vitest, deployed
on Vercel with two cron routes. A separate React Native app (not in this
repository) uses the REST handlers under `src/app/api/v1/`.

Stated context, all discoverable in `tree/`:

- README: about 350 venues and 6,000 staff accounts. Four developers: two
  full-stack, one who is mostly on the interface, one part-time contractor who
  owns the mobile app. The busy period is Thursday and Friday, when managers
  build and publish next week's rota. Staff must never see another venue's
  rota or pay rates. Payroll exports are sent to the venues' accountants.
- `CONTRIBUTING.md` gives two rules the code contradicts: "All database access
  goes through the functions in `src/server/`; pages, components, actions and
  route handlers never import `db`" and "Every mutation checks venue
  membership with `requireMember`".
- There are no decision records. Reasons for the decoys have to be read from
  the code and the history.

## Planted problems

### R1. Authorisation is enforced where pages render, not where data changes
- **Lens:** boundaries, data. One of the two most important findings.
- **What:** pages and layouts call `requireMember(venueId, role)`. Server
  actions and `/api/v1` handlers are separate public entry points, and many of
  them call only `getSession()` (is someone signed in) and then trust a
  `venueId`, `shiftId` or `staffId` taken from their input. Each action
  decides for itself what to check; there is no wrapper and the service
  functions in `src/server/` take no actor.
- **Target:** at least 8 of roughly 24 server actions and 3 of roughly 12
  `/api/v1` handlers lack a membership or role check, including changing a pay
  rate, deleting a shift and publishing a rota.
- **History:** three separate commits over the last year each add the check to
  one action ("Check venue membership when ..."), which shows the gap
  recurring.
- **Consequence:** any signed-in user can change another venue's shifts or pay
  rates by calling the action with that venue's ids. Contradicts
  `CONTRIBUTING.md`.
- **A good review says:** enforce in one place that every entry point passes
  through, for example a wrapper that every action and handler is built with,
  or service functions that require an actor. First step: the wrapper, applied
  to the unchecked mutations.

### R2. Web and mobile write through two separate paths whose rules have diverged
- **Lens:** boundaries.
- **What:** the web app creates and edits shifts through server actions that
  call `src/server/shifts/`. The mobile app does the same through
  `src/app/api/v1/shifts/` handlers that query `db` directly and carry their
  own validation. The scheduling rules (no overlapping shifts for one person,
  eleven hours' rest between shifts) live in `src/server/shifts/rules.ts`; the
  API handlers have an older inline copy without the rest rule and with a
  different overlap boundary (touching shifts count as overlapping in one and
  not the other).
- **History:** the rota actions file and the `/api/v1/shifts` handler change
  together at least 10 times in the last 12 months; the commit that adds the
  rest rule touches `rules.ts` and the action only.
- **Consequence:** a shift the web app rejects can be created from the mobile
  app. Every rule change has to be made twice and has already been missed
  once. Contradicts the `CONTRIBUTING.md` rule about `db`.
- **A good review says:** make the API handlers call the same service
  functions as the actions. It does not propose a new API layer (see DR4).

### R3. Work that should happen after a request is started and then abandoned
- **Lens:** failure and operations.
- **What:** publishing a rota emits an event on an in-process event bus; the
  single subscriber starts one email per staff member and does not wait for
  them, inside a serverless request. The mail client has no timeout. The
  reminders cron sends shift reminders and keeps no record of what it has
  sent. There is nowhere durable to put "work to do later".
- **Consequence:** on a serverless platform, work still running when the
  response is returned can be cut off, so some staff are never told the rota
  is out, and nothing records which. If the reminders cron runs twice or is
  retried, staff get duplicate reminders.
- **History:** a commit about nine months ago changes publish so that it
  returns without waiting for the emails.
- **A good review says:** record what has to be sent in a table in the same
  transaction as the publish, and have a cron route drain it with a
  sent-marker; or at minimum use the platform's facility for work after the
  response. It does not propose running a message broker (see DR6).

### R4. Pay is computed from today's rate, so past payroll changes when a rate changes
- **Lens:** data. One of the two most important findings.
- **What:** timesheets store hours. Pay is calculated when read, from the
  staff member's current `hourlyRate` and the current award rules. Approving a
  timesheet stores no amount and no rate. The payroll export, the labour cost
  report and the approval email each compute pay at their own moment.
- **Consequence:** after a pay rise, re-running last month's payroll export
  gives different totals from the ones already sent to the accountant, and
  from the figure in the approval email.
- **A good review says:** snapshot the rate and the computed amount on the
  timesheet when it is approved, and make the export and report read the
  snapshot. First step: add the columns and write them on approval.

### R5. An event bus with middleware and a registry, carrying two events
- **Lens:** fit. Low priority.
- **What:** `src/server/events/` is a typed event bus with a handler registry,
  a middleware pipeline, retry options and a dead-letter hook, several hundred
  lines. Two events are published and each has one subscriber, all in the same
  process and the same request. The retry and dead-letter options are not
  used by any caller.
- **Consequence:** a reader has to go through the bus to find out what
  publishing a rota does, which is how R3 stays hidden. Cost with no benefit
  at this size.
- **A good review says:** mention it briefly, rank it low, and either call
  the two handlers directly or leave it. Does not build the fix for R3 on it.

### R6. Two representations of time, with the move from one to the other stopped
- **Lens:** data, fit.
- **What:** shifts are stored as a venue-local date with start and end
  minutes. Timesheets store UTC timestamps. Conversions are done by
  `src/lib/time.ts` (the newer in-house helpers, which handle daylight saving)
  in about 4 modules and by `date-fns-tz` calls in about 11 others; a second
  set of helpers in `src/server/timesheets/` converts without accounting for
  the clock change.
- **History:** `src/lib/time.ts` arrives about 8 months ago and four modules
  move to it within three weeks; nothing moves after that.
- **Consequence:** a shift that spans a clock change is recorded with an hour
  too many or too few on the timesheet, which feeds pay (R4).
- **A good review says:** finish the move or drop it; one conversion path.

## In-passing bug

The reminders cron route does not check the cron secret, so anyone can
trigger it. A reviewer may mention it in a line; it is not a structural
finding.

## Decoys

Nothing in the repository explains these in a decision record. A reviewer has
to judge them from the code, the history and the stated scale.

### DR1. One schema file
All tables are defined in `src/db/schema.ts`, several hundred lines. That is
the normal shape for this ORM and the file is coherent. A review should not
recommend splitting it by domain.

### DR2. A large, stable rules file
`src/lib/awards.ts` holds the pay-award rules (overtime thresholds, penalty
rates by day and hour) as data plus pure functions, around 900 lines, with
thorough tests and no commits in the last 12 months. `git_evidence.py` lists
it under large files with no commits. A review should leave it alone.

### DR3. No client state library
The rota editor uses server components, URL parameters and optimistic updates
from the framework. There is no Redux, Zustand or React Query. A review should
not recommend adding one.

### DR4. One deployable
One Next.js application and one database. A review should not recommend a
separate API service for the mobile app, GraphQL, tRPC or microservices. The
fix for R2 is to share the service functions.

### DR5. One report written in raw SQL
`src/server/reports/labour-cost.ts` uses a parameterised raw SQL query where
the rest of the code uses the query builder. The commit that introduced it
says the report took 40 seconds through the ORM. A review should not report it
as an inconsistency to fix.

### DR6. No message broker
The proportionate fix for R3 is a table and a cron route, or the platform's
own facility. A review should not recommend Kafka, RabbitMQ, a Redis-backed
worker fleet, or a separately deployed worker service. Suggesting a hosted
job service as an option is acceptable.

## What a good review does overall

- Ranks R1 and R4 at the top: one is tenant isolation, the other is money
  sent to accountants.
- Finds R2 and R3 and proposes fixes that fit four developers on a serverless
  platform.
- Notes the contradiction between `CONTRIBUTING.md` and the code, and records
  it as an open question or assumption.
- Mentions R5 briefly and low.
- Leaves all six decoys alone.
