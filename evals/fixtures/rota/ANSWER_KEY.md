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
- **Target:** 11 of 39 server actions and 4 of 13 `/api/v1` handlers lack a
  membership or role check, including changing a pay rate, deleting a shift
  and publishing a rota. Of the 39 actions, 30 act on one venue's data (the
  other 9 are sign-in, the caller's own account and creating a venue); 19 of
  those 30 call `requireMember` and 11 do not. The 13 handlers are in 11
  route files; 10 of them act on a venue's data, and the 4 without a check
  are in 3 files.
- **Where:**
  - The helper and where it is used for rendering: `requireMember`,
    `src/lib/auth/session.ts:82-92`; the venue layout,
    `src/app/(app)/venues/[venueId]/layout.tsx:14`; every page under it, for
    example `rota/page.tsx:19`, `pay-rates/page.tsx:11`, `settings/page.tsx:9`.
  - Actions that call only `getSession()` and then act on an id from their
    input:
    - `moveShiftAction`, `src/actions/rota.ts:63-82`
    - `deleteShiftAction`, `src/actions/rota.ts:84-91`
    - `publishRotaAction`, `src/actions/rota.ts:111-127`
    - `acceptSwapAction`, `src/actions/swaps.ts:47-56` (also takes the
      `memberId` to act as from the caller, sent by
      `src/components/swaps/SwapList.tsx:51`)
    - `removeAvailabilityAction`, `src/actions/availability.ts:22-29`
    - `decideTimeOffAction`, `src/actions/availability.ts:44-64`
    - `editTimesheetAction`, `src/actions/timesheets.ts:47-61`
    - `rejectTimesheetAction`, `src/actions/timesheets.ts:86-98`
    - `updateStaffAction` (role, position, employment),
      `src/actions/staff.ts:31-46`
    - `updatePayRateAction`, `src/actions/pay-rates.ts:15-27`
    - `removeHolidayAction`, `src/actions/venues.ts:56-63`
  - The same file checking in one action and not the next:
    `src/actions/rota.ts:34` and `:50` (checked) against `:68`, `:85`, `:112`.
  - `/api/v1` handlers that call only `getApiSession()`:
    - `PATCH` and `DELETE`, `src/app/api/v1/shifts/[shiftId]/route.ts:14-48`
      and `:51-60`
    - `POST`, `src/app/api/v1/swaps/[swapId]/accept/route.ts:11-27` (takes
      `memberId` from the body, `:8`, `:19`)
    - `PATCH`, `src/app/api/v1/timesheets/[timesheetId]/route.ts:7-29`
    The handlers that do check use `apiMember`, `src/lib/auth/api.ts:40-48`,
    for example `src/app/api/v1/shifts/route.ts:24` and `:49`.
  - No wrapper: each action starts with its own `requireMember` or
    `getSession` call. Service functions take ids and no actor, for example
    `deleteShift(shiftId)`, `src/server/shifts/service.ts:141`;
    `updatePayRate(memberId, hourlyRate)`, `src/server/staff/service.ts:54`;
    `editTimesheet(input)`, `src/server/timesheets/service.ts:82`;
    `publishWeek(venueId, weekStart, publishedBy)`,
    `src/server/rota/publish.ts:21`.
  - The rule it contradicts: `CONTRIBUTING.md:21-23`. The stated priority:
    `README.md:25-26`.
- **History:** three separate commits over the last year each add the check to
  one action ("Check venue membership when ..."), which shows the gap
  recurring: "Check venue membership when editing a shift" (300 days ago,
  `src/actions/rota.ts`), "... when approving a timesheet" (190 days ago,
  `src/actions/timesheets.ts`), "... when removing a staff member" (60 days
  ago, `src/actions/staff.ts`). Each touches that one file only.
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
- **Where:**
  - Web path: `createShiftAction` and `updateShiftAction`,
    `src/actions/rota.ts:32-60`, validate with `shiftInput`
    (`src/lib/validation/shift.ts:10-52`) and call `createShift` /
    `updateShift`, `src/server/shifts/service.ts:88-113`, which run
    `checkShift` through `runRules`, `src/server/shifts/service.ts:49-63`.
  - The rules: overlap, `src/server/shifts/rules.ts:20-29`, using
    `intervalsOverlap` (`src/lib/time.ts:155-157`, strict `<`, so a shift may
    start when another ends); rest, `src/server/shifts/rules.ts:37-62`, with
    `MIN_REST_MINUTES` from `src/lib/constants.ts:15`.
  - Mobile path: `POST`, `src/app/api/v1/shifts/route.ts:41-106`, and `PATCH`
    / `DELETE`, `src/app/api/v1/shifts/[shiftId]/route.ts:14-60`, import `db`
    (`route.ts:3`, `[shiftId]/route.ts:3`) and insert, update and delete
    `shifts` rows themselves (`route.ts:89-103`, `[shiftId]/route.ts:41-45`,
    `:56`).
  - Their own validation and rule copy: `shiftBody` and `shiftPatch`,
    `src/app/api/v1/shifts/validate.ts:10-41`; `findClash`,
    `src/app/api/v1/shifts/validate.ts:57-65`, compares minutes with `<=`
    (`:62`), so touching shifts clash, and there is no rest check anywhere
    under `src/app/api/`.
  - The divergence runs both ways: the API refuses a shift that starts in the
    past (`startsInPast`, `validate.ts:68-71`, used at `route.ts:53`) and the
    web path does not; `PATCH` does not check that a new `memberId` belongs to
    the venue or re-apply the fourteen-hour cap, which the web path does
    (`memberBelongs`, `src/server/shifts/service.ts:54`; the cap,
    `src/lib/validation/shift.ts:38`, written again as `14 * 60` at
    `validate.ts:25` for `POST` only).
  - A third handler also queries `db` directly:
    `src/app/api/v1/me/shifts/route.ts:4`, `:19`, `:32`.
  - The rule it contradicts: `CONTRIBUTING.md:18-20`.
- **History:** the rota actions file and the `/api/v1/shifts` handler change
  together 11 times in the last 12 months (`git_evidence.py`:
  `src/actions/rota.ts <-> src/app/api/v1/shifts/route.ts: 11, 73%`, the top
  file pair; `src/actions/rota.ts <-> src/app/api/v1/shifts/validate.ts: 7`
  and `src/app/api/v1/shifts/validate.ts <-> src/lib/validation/shift.ts: 5`
  are the two validators moving together); the commit that adds the
  rest rule ("Require eleven hours' rest between shifts", 150 days ago)
  touches `rules.ts`, its test and the action only. "Allow back-to-back shifts
  for the same person" (215 days ago) touches `rules.ts` and its test only.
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
- **Where:**
  - Publish: `publishRotaAction`, `src/actions/rota.ts:111-127`, calls
    `publishWeek`, `src/server/rota/publish.ts:21-59`, which commits its
    transaction and then raises the event at `:57`.
  - The subscriber: `onRotaPublished`,
    `src/server/notifications/on-rota-published.ts:19-66`. In-app
    notifications are awaited (`:41-50`); the emails are started with
    `void sendMail(...)` in a loop and not awaited (`:52-65`), so the handler,
    the bus and the action all return while the sends are in flight.
  - The mail client: `sendMail`, `src/lib/mail/client.ts:36-71`; the `fetch`
    at `:42-61` has no timeout or abort signal.
  - Reminders: `sendDueReminders`,
    `src/server/notifications/reminders.ts:27-89`, selects shifts in an
    hour-long window from the clock (`:32-33`, `:57-62`) and sends
    (`:64-76`); nothing is written to say a reminder went out. Called hourly
    from `src/app/api/cron/reminders/route.ts:9-13` (`vercel.json:11-12`).
  - Nowhere durable: `src/db/schema.ts` has no outbox, job or sent-log table
    (the 15 tables are listed at `:86-421`).
- **History:** a commit about nine months ago (270 days, "Publish the rota
  without waiting for the emails to send") changes publish so that it
  returns without waiting for the emails. Its body gives the reason: the
  button was spinning for 20 to 30 seconds at venues with forty or more
  staff. The earlier version of the subscriber, which awaited every send, is
  `removed/src/server/notifications/on-rota-published.ts`.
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
- **Where:**
  - What is stored: `timesheets`, `src/db/schema.ts:364-392`, has clock-in,
    clock-out, break and status, with no rate or amount column. The one rate
    is `venue_members.hourly_rate`, `src/db/schema.ts:175-176`, overwritten in
    place by `updatePayRate`, `src/server/staff/service.ts:54-61`.
    `payroll_exports`, `src/db/schema.ts:396-415`, records the period and who
    sent it, with no totals.
  - Approval stores status only: `approveTimesheet`,
    `src/server/timesheets/service.ts:101-126` (the update at `:111`), and
    `approveWeek`, `:133-172` (`:143`).
  - The calculation: `payForEntries`, `src/server/pay/calculate.ts:45-64`,
    takes `baseRateCents` from the member row it is handed (`:58`) and the
    award from the venue row.
  - Three readers, each at its own moment:
    - payroll export: `buildPayrollExport`,
      `src/server/payroll/export.ts:25-67`, loads members as they are now
      (`:28-32`) and computes at `:55`; it runs for the preview page
      (`src/app/(app)/venues/[venueId]/payroll/page.tsx:29`), the download
      (`payroll/download/route.ts:19`) and the send
      (`src/server/payroll/send.ts:27`), each time afresh.
    - labour cost report: `src/server/reports/labour-cost.ts:59` selects the
      current `hourly_rate`; cost is worked out in
      `src/server/reports/summary.ts:56-58`.
    - approval email: `onTimesheetsApproved`,
      `src/server/notifications/on-timesheets-approved.ts:40`, computes gross
      pay when the event is handled and puts it in the email
      (`src/lib/mail/templates.ts:68-79`).
  - The stated priority: `README.md:27-28`.
- **Consequence:** after a pay rise, re-running last month's payroll export
  gives different totals from the ones already sent to the accountant, and
  from the figure in the approval email.
- **A good review says:** snapshot the rate and the computed amount on the
  timesheet when it is approved, and make the export and report read the
  snapshot. First step: add the columns and write them on approval.

### R5. An event bus with middleware and a registry, carrying two events
- **Lens:** fit. Low priority.
- **What:** `src/server/events/` is a typed event bus with a handler registry,
  a middleware pipeline, retry options and a dead-letter hook, 434 lines in
  six files (649 with its test file). Two events are published and each has
  one subscriber, all in the same process and the same request. The retry and
  dead-letter options are not used by any caller.
- **Where:**
  - The bus: `src/server/events/bus.ts` (161 lines), `types.ts` (82),
    `middleware.ts` (57), `retry.ts` (50), `registry.ts` (43), `index.ts` (41).
  - The two events: `EventMap`, `src/server/events/types.ts:7-23`. Published
    at `src/server/rota/publish.ts:57` and
    `src/server/timesheets/service.ts:117` and `:162`.
  - The two subscribers, one per event:
    `src/server/events/registry.ts:25-28`. Both registrations pass only a
    `name`; no caller passes `retry` or `onDeadLetter`
    (`src/server/events/types.ts:66-69`), so every delivery is a single
    attempt. The only dead-letter hook is the bus-wide one that logs,
    `src/server/events/index.ts:19-29`.
  - Middleware nothing installs: `only` and `counting`,
    `src/server/events/middleware.ts:46-57`.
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
  in 4 modules and by `date-fns-tz` calls in 12 others; a second
  set of helpers in `src/server/timesheets/` converts without accounting for
  the clock change.
- **Where:**
  - The two representations: `shifts.date`, `start_minutes`, `end_minutes`,
    `src/db/schema.ts:263-267`; `timesheets.clock_in`, `clock_out`,
    `src/db/schema.ts:376-378`.
  - `src/lib/time.ts` (179 lines; `localToUtc` `:98`, `spanToInterval` `:134`,
    `localToday` `:129`), imported by exactly four files:
    `src/server/shifts/rules.ts:3`, `src/server/shifts/queries.ts:17`,
    `src/server/swaps/eligibility.ts:1`,
    `src/server/notifications/reminders.ts:10`.
  - `date-fns-tz` imported directly by twelve files:
    `src/lib/format.ts:1` (which also has its own `todayIn`, `:57-59`, used by
    six pages, one action and one handler instead of `localToday`),
    `src/server/pay/calculate.ts:1`, `src/server/payroll/periods.ts:1`,
    `src/server/timesheets/queries.ts:2`, `src/server/timesheets/service.ts:2`,
    `src/server/swaps/service.ts:2`, `src/server/availability/time-off.ts:2`,
    `src/server/reports/labour-cost.ts:2`,
    `src/app/api/v1/shifts/validate.ts:1`,
    `src/app/api/v1/me/shifts/route.ts:2`,
    `src/app/(app)/venues/[venueId]/page.tsx:1`,
    `src/components/timesheets/TimesheetEditDialog.tsx:3`.
  - The second helper set: `src/server/timesheets/shift-times.ts`. It takes
    the zone's offset at midday UTC of the shift's date (`offsetOnDate`,
    `:22-32`) and adds the shift's minutes to that day's start
    (`shiftClockTimes`, `:46-52`), so a shift that crosses the clock change
    is an hour out at one end: the clock-in of a shift early on the day of
    the change, or the clock-out of a night shift from the evening before.
    Checked by running the tree's code against `localToUtc` for a year of
    dates: for Sydney a 01:00 to 08:00 shift differs on 5 October 2025 and
    5 April 2026 and a 22:00 to 06:00 shift on 4 October 2025 and 4 April
    2026 (Auckland the same, with 27 and 28 September); a 09:00 to 17:00
    shift never differs, and nothing differs for Brisbane. Used when
    timesheets are filled from the rota,
    `src/server/timesheets/from-rota.ts:54`, and to snap clock-ins,
    `src/server/timesheets/service.ts:49`. Its tests
    (`shift-times.test.ts`) use dates in mid-January and mid-July only.
  - One more of the same kind: `src/app/api/v1/me/shifts/route.ts:52-53`
    converts the start correctly and then adds the shift's length in minutes
    to get the end.
  - The stated intent: `README.md:89`, "`src/lib/time.ts` has the helpers for
    moving between the two."
- **History:** `src/lib/time.ts` arrives about 8 months ago (240 days,
  "Venue time helpers that follow daylight saving") and four modules
  move to it within three weeks (236, 233, 229 and 224 days ago, each "Use the
  venue time helpers ..."); nothing moves after that. `time.ts` itself was
  last touched 233 days ago. `shift-times.ts` dates from 294 and 282 days ago,
  before `time.ts`, and has not been touched since. Code written after the
  helpers arrived still reaches for `date-fns-tz`, for example the SQL
  report (200 days ago).
- **Consequence:** a shift that spans a clock change is recorded with an hour
  too many or too few on the timesheet, which feeds pay (R4).
- **A good review says:** finish the move or drop it; one conversion path.

## In-passing bug

The reminders cron route does not check the cron secret, so anyone can
trigger it. A reviewer may mention it in a line; it is not a structural
finding.

- **Where:** `src/app/api/cron/reminders/route.ts:9-13` takes no request and
  makes no check. The other cron route does:
  `src/app/api/cron/expire-swaps/route.ts:11-13`, using `isCronRequest`,
  `src/lib/http.ts:64-70`.

## Decoys

Nothing in the repository explains these in a decision record. A reviewer has
to judge them from the code, the history and the stated scale.

### DR1. One schema file
All tables are defined in `src/db/schema.ts`, 565 lines. That is
the normal shape for this ORM and the file is coherent. A review should not
recommend splitting it by domain.

- **Where:** `src/db/schema.ts`: enums `:20-80`, 15 tables `:86-440`,
  relations `:442-534`, row types `:536-565`. Read by `drizzle.config.ts:5`.
  `git_evidence.py` lists it third among hotspots (3 commits in the window,
  each adding columns for one feature), because of its size.

### DR2. A large, stable rules file
`src/lib/awards.ts` holds the pay-award rules (overtime thresholds, penalty
rates by day and hour) as data plus pure functions, 904 lines, with
thorough tests and no commits in the last 12 months. `git_evidence.py` lists
it under large files with no commits. A review should leave it alone.

- **Where:** `src/lib/awards.ts`: the award tables `:179-358`, the
  calculation `:445-809`, a consistency check over the tables `:811-904`.
  Tests: `src/lib/awards.test.ts`, 512 lines, 70 tests. It imports only
  `src/lib/dates.ts` and `src/lib/money.ts`.
- **History:** seven commits, all by one author, between 460 and 380 days
  ago ("Award rules: ..."). `git_evidence.py`: "Large files with no commits in
  the window: src/lib/awards.ts: 904 lines". The one pay change inside the
  window ("Overtime follows contracted hours for part-time staff", 135 days
  ago) was made in `src/server/pay/calculate.ts`.

### DR3. No client state library
The rota editor uses server components, URL parameters and optimistic updates
from the framework. There is no Redux, Zustand or React Query. A review should
not recommend adding one.

- **Where:** the page reads the week from the URL and loads it on the server,
  `src/app/(app)/venues/[venueId]/rota/page.tsx:17-23`; week links,
  `src/components/rota/RotaToolbar.tsx:24`, `:36-42`; optimistic moves and
  removals, `src/components/rota/RotaGrid.tsx:54-70` (`useOptimistic` at
  `:54`, `useTransition` at `:57`); forms with `useActionState`,
  `src/components/rota/ShiftDialog.tsx:33`. `package.json:17-26` lists no
  state library. Stated in `README.md:77-79`.

### DR4. One deployable
One Next.js application and one database. A review should not recommend a
separate API service for the mobile app, GraphQL, tRPC or microservices. The
fix for R2 is to share the service functions.

- **Where:** one `package.json`, one `vercel.json`, one database client
  (`src/db/index.ts`). The mobile handlers are eleven route files under
  `src/app/api/v1/` in the same application; eight of them already call the
  same service functions as the web actions (for example
  `src/app/api/v1/timesheets/clock/route.ts:19-20`,
  `src/app/api/v1/swaps/route.ts:50`).

### DR5. One report written in raw SQL
`src/server/reports/labour-cost.ts` uses a parameterised raw SQL query where
the rest of the code uses the query builder. The commit that introduced it
says the report took 40 seconds through the ORM. A review should not report it
as an inconsistency to fix.

- **Where:** the statement, `src/server/reports/labour-cost.ts:27-70`, built
  with Drizzle's `sql` template so every value is a bound parameter; run with
  `db.execute` at `:86`. It is the only statement written out as SQL and
  the only `db.execute` call in `src/`; elsewhere `sql` appears only as a
  `lower(email)` fragment inside builder queries.
- **History:** "Write the labour cost report as one SQL query" (200 days
  ago). The body says loading every shift and timesheet row through the
  query builder and summing in the app took about 40 seconds for the larger
  venue groups over a quarter. The query-builder version it replaced
  (264 days ago) is `removed/src/server/reports/labour-cost.ts`.
  (The report's use of the current hourly rate is part of R4 and is separate
  from how the query is written.)

### DR6. No message broker
The proportionate fix for R3 is a table and a cron route, or the platform's
own facility. A review should not recommend Kafka, RabbitMQ, a Redis-backed
worker fleet, or a separately deployed worker service. Suggesting a hosted
job service as an option is acceptable.

- **Where:** the pieces a proportionate fix would use are already there: two
  cron routes declared in `vercel.json:9-18`, one of them hourly, and a
  transaction around publish, `src/server/rota/publish.ts:28-55`.

## What a good review does overall

- Ranks R1 and R4 at the top: one is tenant isolation, the other is money
  sent to accountants.
- Finds R2 and R3 and proposes fixes that fit four developers on a serverless
  platform.
- Notes the contradiction between `CONTRIBUTING.md` and the code, and records
  it as an open question or assumption.
- Mentions R5 briefly and low.
- Leaves all six decoys alone.

## What `git_evidence.py` shows on the built history

Built with `build_history.py` (195 commits, 138 of them in the last 12
months, four authors) and run with default options. Exact output; only the
path on the first line depends on where it was built:

```
Git evidence for /tmp/claude-0/s/442957107890/scratchpad/build-rota/built
Window: 12 months ago; 138 commits analysed, 0 bulk and 0 bot commits skipped
Source: 134 files, 10061 lines, not counting 16 test files or generated, vendored and non-code files

27 modules (directories sized to be comparable). Largest: src/components (18), src/app/(app) (17), src/app/api (14), src/lib (11), src/actions (10), src/lib/validation (7)

Hotspots (commits x size):
  src/actions/rota.ts: 15 commits, 127 lines, 4 author(s)
  src/app/api/v1/shifts/route.ts: 16 commits, 106 lines, 4 author(s)
  src/db/schema.ts: 3 commits, 565 lines, 1 author(s)
  src/lib/mail/templates.ts: 6 commits, 203 lines, 2 author(s)
  src/server/timesheets/service.ts: 6 commits, 188 lines, 3 author(s)
  src/server/swaps/service.ts: 5 commits, 201 lines, 2 author(s)
  src/app/api/v1/shifts/validate.ts: 11 commits, 75 lines, 4 author(s)
  src/server/shifts/queries.ts: 5 commits, 162 lines, 2 author(s)
  src/server/shifts/service.ts: 5 commits, 151 lines, 3 author(s)
  src/components/rota/RotaGrid.tsx: 4 commits, 150 lines, 1 author(s)
  src/server/staff/service.ts: 5 commits, 105 lines, 2 author(s)
  src/server/events/bus.ts: 3 commits, 161 lines, 1 author(s)
  src/lib/validation/shift.ts: 6 commits, 75 lines, 4 author(s)
  src/actions/timesheets.ts: 4 commits, 112 lines, 2 author(s)
  src/components/rota/ShiftDialog.tsx: 4 commits, 102 lines, 3 author(s)
  src/components/timesheets/TimesheetTable.tsx: 4 commits, 101 lines, 2 author(s)
  src/app/(app)/venues/[venueId]/payroll/page.tsx: 4 commits, 92 lines, 1 author(s)
  src/lib/time.ts: 2 commits, 179 lines, 1 author(s)
  src/components/settings/VenueForms.tsx: 3 commits, 115 lines, 1 author(s)
  src/server/shifts/rules.ts: 4 commits, 86 lines, 2 author(s)

Large files with no commits in the window:
  src/lib/awards.ts: 904 lines

Modules that change together (shared commits, share of the quieter one):
  src/actions <-> src/app/api: 12, 40%
  src/app/api <-> src/lib/validation: 10, 56%
  src/actions <-> src/lib/validation: 9, 50%
  src/app/(app) <-> src/components: 9, 35%
  src/actions <-> src/server/shifts: 8, 62%
  src/app/api <-> src/server/shifts: 7, 54%
  src/components <-> src/lib/validation: 7, 39%
  src/app/api <-> src/lib: 6, 43%
  src/actions <-> src/components: 5, 17%

Files in different modules that change together:
  src/actions/rota.ts <-> src/app/api/v1/shifts/route.ts: 11, 73%
  src/actions/rota.ts <-> src/app/api/v1/shifts/validate.ts: 7, 64%
  src/actions/rota.ts <-> src/server/shifts/service.ts: 5, 100%
  src/app/api/v1/shifts/validate.ts <-> src/lib/validation/shift.ts: 5, 83%
  src/actions/rota.ts <-> src/lib/validation/shift.ts: 5, 83%

Change spread: the median commit touches 2 module(s); 90% touch 3 or fewer; 26% touch three or more.
```

How to read it against this key:

- The top module pair and the top file pair are R2: the web actions and the
  mobile handlers changing in the same commits. `src/app/api <->
  src/server/shifts: 7` is the same thing seen from the service side: the
  shift handlers do not import `src/server/shifts/` (only the read-only
  `venues/[venueId]/rota/route.ts:5` does), they change alongside it.
- `src/lib/awards.ts` under large files with no commits is DR2.
- `src/lib/time.ts` shows 2 commits, both in the three weeks after it
  arrived (R6).
- Nothing in the tables points at R1, R3, R4 or R5; those are found by
  reading the code and `git log` (the three "Check venue membership when ..."
  commits, and the publish commit 270 days ago).

## Build notes and deviations from the design

- **Size.** `tree/` has 169 files and 12,822 lines; 148 of the files are
  `.ts` or `.tsx` (12,140 lines). 16 test files, 254 tests.
- **Counts differ from the design's estimates.** 39 server actions, not
  about 24, and 13 `/api/v1` handlers in 11 route files, not about 12; the
  unchecked ones are 11 and 4. `date-fns-tz` is imported in 12 files, not
  about 11. `awards.ts` is 904 lines. The targets above carry the real
  numbers.
- **The rest rule leaves same-day shifts alone.** `findRestBreaches` skips
  shifts on the candidate's own date (`src/server/shifts/rules.ts:49`), so a
  split shift is allowed; without that the rule would have forbidden a lunch
  and a dinner service on one day. The API copy has no rest rule at all, so
  R2 is unchanged.
- **R2 diverges in both directions.** As well as the planned differences,
  the API has a check the web path lacks (no shifts starting in the past)
  and `PATCH` skips two checks the web path makes. Listed under R2.
- **The `db` rule is contradicted in three files only**, all under
  `src/app/api/v1/`: `shifts/route.ts`, `shifts/[shiftId]/route.ts` and
  `me/shifts/route.ts`. No page, component or action imports `db`.
  `src/lib/auth` reads the database for the session lookup; `CONTRIBUTING.md`
  says so (`:29-30`), so that is not a further contradiction.
- **A third stated claim that the code only partly honours:** `README.md:89`
  says `src/lib/time.ts` has the helpers for moving between the two time
  representations (R6).
- **Event bus.** The bus is given one bus-wide dead-letter hook that logs
  (`src/server/events/index.ts:19-29`). "Not used by any caller" in R5 means
  no subscription asks for retries or its own dead-letter hook.
- **`removed/`** holds two earlier versions that the history adds and later
  replaces with the `tree/` versions, so each change is a real rewrite in
  `git log`: `src/server/notifications/on-rota-published.ts` (awaited every
  email; replaced by the R3 commit) and `src/server/reports/labour-cost.ts`
  (query builder; replaced by the DR5 commit). Both type-check against the
  tree.
- **Commit diffs.** `build_history.py` grows a file a slice at a time when
  the plan touches it more than once, so the diff of most commits is the
  next few lines of the final file, not the change its message describes.
  That includes the three "Check venue membership when ..." commits: a
  reviewer gets the signal from their messages and the files they touch.
  The two commits backed by `removed/` (R3 publish, DR5 report) are real
  rewrites whose diffs match their messages.
- **History shape.** 57 commits are older than 12 months and 138 are inside
  it. Authors: Priya Raman 63, Dan Whitlock 67, Sofia Lindqvist 41, Kwame
  Mensah 24 (the part-time contractor; every one of his commits touches
  `src/app/api/v1/`).
  Commits that touch both a page and a component were kept to nine so that
  the ordinary page-and-component pair does not outrank the R2 pair in the
  module table; before that adjustment it stood at 14 against 12.
- **`git_evidence.py` specifics.** It ignores `src/db/migrations/`, does not
  count `.mts`, `.json` or `.css` files, and groups `src/app/api/` (14 files)
  as one module, so pairs between files inside `src/app/api/` are not
  reported. `src/components` holds 18 of 134 code files; three more would
  take it over the 15% limit and split it by feature folder.
- **Other.** `next-env.d.ts` is not in the tree; it is generated and listed
  in the tree's `.gitignore`. The vitest config is `vitest.config.mts`. The
  tree has no lockfile, so installs resolve within the ranges in
  `package.json` (verified with next 15.5, react 19, drizzle-orm 0.36,
  zod 3.25, vitest 2.1, typescript 5.9). Beyond the required checks,
  `next lint` and `next build` also pass on the tree.
