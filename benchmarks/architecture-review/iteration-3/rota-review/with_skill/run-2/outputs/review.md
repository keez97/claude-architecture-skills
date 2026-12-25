# Architecture review: Rota (whole repo)

## Verdict

The overall shape is right for a team of four: one deployable, one database, thin pages, well-tested pure rule modules. What will hurt you is that the README's two "matter more than anything" promises are not enforced by the structure. Venue isolation depends on each entry point remembering a check, and 15 write paths don't have it. The payroll export is a live recalculation that nothing freezes. Fix the authorisation gap first: it is exploitable today by any signed-in user, and it undermines payroll too.

## Basis

- **Depth:** about 10,000 lines of source, so I read it myself rather than sampling. Server, actions, API handlers, schema, auth, mail and events were read line by line. Pages and components were read for what data they pass and which actions they call. `src/lib/awards.ts` was read for structure only, not rule by rule.
- **Drivers applied**, in order:
  1. Staff never see another venue's rota or pay rates (README).
  2. Payroll export numbers are right (README).
  3. Thursday/Friday publishing and Monday approval/export must work (inferred from the README and the no-merge rule).
  4. `/api/v1` responses only gain fields (CONTRIBUTING).
  5. Four people, one part-time, can change any feature (inferred).
- **Git evidence:** 138 commits over 12 months, used for hotspots and co-change. Commit messages and file lists were usable; I did not rely on commit contents.
- **Nothing was run.** No tests, no app, no database.

**Assumptions, since nobody was available to ask:**
- A sent payroll export is meant to be a fixed record, not a figure that can change later.
- The mobile shift editor is meant to apply the same scheduling rules as the web editor.
- Migrations are run by hand; there is no CI or deploy step outside this repo that I can't see.
- There is no firm plan to add more event-bus subscribers.
- No earlier review, decision records or saved preferences were available; I could not read the memory directory.

I wrote these drivers and assumptions to `docs/architecture/principles.md` (uncommitted) so the team can correct them. Delete it if you don't want it.

## Findings

### F1 · Any signed-in user can change another venue's pay rates, roles, shifts and timesheets — confidence: high

**Evidence**
- 11 of 30 venue-scoped server actions check only that a session exists, then pass a client-supplied id to a service. Examples: `updatePayRateAction` (`src/actions/pay-rates.ts:16`), `updateStaffAction` (`src/actions/staff.ts:32`), `publishRotaAction`, `moveShiftAction`, `deleteShiftAction` (`src/actions/rota.ts:68,85,112`), `editTimesheetAction`, `rejectTimesheetAction` (`src/actions/timesheets.ts:48,87`).
- 4 of 7 venue-scoped mobile write handlers do the same: `src/app/api/v1/shifts/[shiftId]/route.ts:14,51`, `src/app/api/v1/swaps/[swapId]/accept/route.ts:19`, `src/app/api/v1/timesheets/[timesheetId]/route.ts:16`.
- The services can't catch it: they filter by row id only (`src/server/staff/service.ts:39-61`, `src/server/shifts/service.ts:141`, `src/server/timesheets/service.ts:82-97`).
- The history has two one-off fixes of this same class: "Check venue membership when editing a shift" and "…when removing a staff member".
- No test touches an action or handler; all 16 test files are pure functions.

**Why it matters**
- Drivers 1 and 2. A staff member can submit `updateStaffAction` with their own member id and `role=owner`, then open pay rates and payroll for that venue.
- Anyone with a timesheet or member id can change hours or rates that feed the export.
- The rule exists in CONTRIBUTING, but a missed check looks identical to a correct one in review.

**Recommendation**
- Make the service layer require the venue. Every by-id service function takes the `MemberContext` from `requireMember`/`apiMember` and adds `venue_id = ctx.venue.id` to its `WHERE`.
- Role checks stay in the entry point, but a forgotten one then fails closed on other venues.
- First step: patch the 15 entry points with the load-then-`requireMember` pattern already used by `updateShiftAction` (`src/actions/rota.ts:48-50`). Then convert services one feature at a time, starting with staff, pay rates and timesheets.
- Add one database-backed test per feature that calls the service with another venue's id.

**Cost / risk**
- About 15 small edits for the first step.
- The signature change touches every service and caller, but it is mechanical and the type checker finds the callers.
- It needs a test database, which you don't have yet (see F5).

**Not verified**
- Whether any of this has been exploited.
- Ids are UUIDs, so cross-venue attacks need a leaked id; same-venue ones don't.

### F2 · A payroll export can't be reproduced, and its inputs stay editable after it is sent — confidence: high

**Evidence**
- `buildPayrollExport` (`src/server/payroll/export.ts:25-56`) recomputes from live rows every time: current `hourlyRate`, employment type, venue award, holidays and timesheets.
- The `payroll_exports` table stores only period, sender and time (`src/db/schema.ts:396-415`). No figures, no file.
- `editTimesheet` has no status check and resets an approved entry to `submitted` (`src/server/timesheets/service.ts:82-97`). `editableByOwner` exists and is tested, but nothing calls it.
- Award loadings and allowances are constants with no effective date (`src/lib/awards.ts:189-232`).

**Why it matters**
- Driver 2. After Monday's export, a rate change, an award-table deploy, a holiday edit or a timesheet correction silently changes what that period "was".
- An entry edited after sending drops out of a re-download entirely.
- When an accountant queries a figure, you cannot show what was sent or why it differs now.

**Recommendation**
- Treat a sent export as a record. Store the CSV and per-person rows (rate, minutes by line, gross) with the `payroll_exports` row, and show history from that.
- Refuse edits to approved entries in a sent period unless a manager explicitly reopens it.
- First step: add a `csv` column, write it in `sendPayrollExport` and `recordDownload`, and add the status guard to `editTimesheet`.
- Effective-dated rates can wait; the snapshot removes most of the need.
- Change my mind if accountants are expected to always pull the latest figures. Then keep live calculation, but still store what was sent.

**Cost / risk**
- One migration and three files for the first step.
- The edit guard changes behaviour managers may rely on; it needs a reopen path.

**Not verified**
- How often past periods are re-exported in practice.

### F3 · The mobile shift editor is a second implementation of the rota rules, and has already drifted — confidence: high

**Evidence**
- `src/app/api/v1/shifts/route.ts` and `[shiftId]/route.ts` query `db` directly, with their own schema and clash check in `src/app/api/v1/shifts/validate.ts`. They do not call `src/server/shifts/service.ts`.
- They are the top hotspot: `src/actions/rota.ts` and the API route changed together in 11 commits (73%).
- Two rule changes did not reach the mobile path. Back-to-back shifts are allowed on web (`src/lib/time.ts:156`, strict) but refused on mobile (`validate.ts:62`, inclusive). The eleven-hour rest rule (`src/server/shifts/rules.ts:37`) is absent on mobile.
- Mobile PATCH never checks that the new member belongs to the venue.
- 5 of 14 handler methods return raw table rows (`shifts` GET/POST/PATCH, `swaps` POST and accept).

**Why it matters**
- Driver 5: every scheduling change is done twice, by different people, and the part-time owner of the copy is in two days a week.
- Driver 4: a column rename in `src/db/schema.ts` becomes a breaking change for app versions you can't recall.
- The other mobile handlers already map fields explicitly and call services; this is three files out of step.

**Recommendation**
- Have the shift handlers call `createShift`, `updateShift` and `deleteShift`.
- Keep `shiftBody` as the wire format and delete `findClash`.
- Move the "starts in the past" rule into the service if web should have it too.
- Map responses field by field, as `src/app/api/v1/venues/[venueId]/rota/route.ts` does.
- First step: write the explicit response mapper for shifts with today's field names, so nothing changes for the app. Then swap the handler bodies one method at a time.
- The CONTRIBUTING rule should stand; the code should give way.

**Cost / risk**
- Three handler files and one validator.
- Mobile managers will start seeing rest-rule refusals, and the error codes for refusals change. Agree those with Kwame before shipping.

**Not verified**
- Which response fields the released app versions actually read.

### F4 · Rota and reminder emails can be lost or duplicated with nothing to show it — confidence: medium

**Evidence**
- `onRotaPublished` fires `void sendMail(...)` per member and returns (`src/server/notifications/on-rota-published.ts:54-65`). Nothing keeps the function alive after the response.
- `approveWeek` awaits one event per member, each a sequential mail call (`src/server/timesheets/service.ts:161-170`). `sendMail` has no timeout (`src/lib/mail/client.ts:42`).
- Reminders keep no record of what was sent (`src/server/notifications/reminders.ts:27-89`). The run makes 1 + N queries for N venues, with a 60-second limit.
- The bus is 434 lines across 5 files for 2 subscribers. No registration sets a retry policy, and `QUICK_RETRY`, `only` and `counting` are unused outside tests.
- Templates for swap decided, swap requested, time-off decided and timesheet rejected exist in `src/lib/mail/templates.ts`, but nothing sends them.

**Why it matters**
- Driver 3. The Thursday publish is when staff learn their shifts, and those emails are the ones not guaranteed to leave.
- On Monday, a slow mail provider holds the approval action open for every member in turn.
- A failed or repeated reminder run skips or doubles an hour of reminders, and you'd find out from customers.

**Recommendation**
- Add an `outbound_emails` table (recipient, template, payload, a unique key such as `reminder:<shiftId>`, sent-at).
- Write rows where the decision is made, send after the response with Next's `after()`, and let the hourly cron sweep unsent rows.
- That gives retry and dedupe that survive a restart, which the in-process bus cannot. Stop adding to the bus, and fold its two handlers into direct calls when the table lands.
- First step: wrap the publish sends in `after()` and add `AbortSignal.timeout` to the `fetch` in `sendMail`.

**Cost / risk**
- First step is two files.
- The table is one migration plus changes to the three send sites and the cron route.

**Not verified**
- Vercel's current behaviour for un-awaited work and for cron delivery guarantees. The sandbox blocked the docs, so this rests on my recollection; that is why confidence is medium.

### F5 · Nothing between merge and production exercises the database paths or orders migrations — confidence: medium

**Evidence**
- "Merging to `main` deploys to production" (`CONTRIBUTING.md:12`).
- The repo has no CI configuration; checks are run by convention.
- `build` is `next build` only, and `db:migrate` is a separate manual script (`package.json:7,14`).
- Tests cover only code that needs no database (`README.md:128`).

**Why it matters**
- Drivers 1 and 2 live in queries, transactions and authorisation checks, which are exactly what is untested.
- A merge that needs a migration depends on someone running it at the right moment.
- Rollback order is in nobody's file.

**Recommendation**
- Add a CI workflow that runs typecheck, lint and tests against a Postgres service container and applies migrations to it.
- Add a small set of service-level tests, starting with the cross-venue tests from F1 and a payroll export fixture.
- Run `db:migrate` as a deploy step, and keep migrations additive so the previous build still runs.
- First step: the CI file with the existing three checks.

**Cost / risk**
- One workflow file and a test-database helper.
- This softens the "tests need no database" principle, so it needs the team's agreement.

**Not verified**
- Checks or migration steps configured in GitHub or Vercel settings outside the repo.

## Suggested order

1. **F1 first step** (patch the 15 entry points). Small, and it closes a live hole.
2. **F5 CI and test database.** It makes the F1 service conversion and the F2 changes safe to do.
3. **F2 snapshot and edit guard**, ideally before the next award-rate change.
4. **F1 service-layer conversion and F3 together.** F3 routes the mobile handlers through the same services, so do them in one pass per feature.
5. **F4.** Take the `after()` and timeout step any time; do the table when someone next touches notifications.

## Deliberately not recommending

- **Splitting the mobile API into its own service:** one team, one database, and the handlers should share more code, not less.
- **A message broker or hosted queue:** a table plus the existing cron covers the volume described.
- **Postgres row-level security for venue isolation:** stronger, but awkward with a transaction pooler (`prepare: false` suggests one), and F1 gets most of the benefit.
- **A repository layer or splitting `src/db/schema.ts`:** it is 565 lines with 3 commits, and nobody is paying for it.
- **Touching `src/lib/awards.ts`:** 904 lines, no commits this year, and a 512-line test file.
- **A client-side store for the rota editor:** URL state plus optimistic updates is working.
- **Aligning the labour report with payroll:** the simplification is documented and intentional.

## Worth preserving

- Rules as pure functions with tests beside them: `src/server/shifts/rules.ts`, `src/server/swaps/eligibility.ts`, `planCopy`, pay periods, awards.
- Pages map rows to explicit props before handing them to client components. The rota page passes only id, name and position, so pay rates never reach the browser.
- `requireMember` answers 404 rather than 403, and session and API tokens are stored as keyed hashes.
- The time model (venue-local date plus minutes for shifts, UTC for timesheets) and integer cents are applied consistently.
- `publishWeek` updates the week and its shifts in one transaction.

## Noticed in passing

- `/api/cron/reminders` has no `isCronRequest` check, unlike `expire-swaps`. Anyone can trigger a reminder run.
- `src/lib/env.ts:7,11` defaults `SESSION_SECRET` and `CRON_SECRET` to the dev values in every environment. A missing production variable boots with a public secret.
- `acceptSwapAction` and the mobile accept handler take the accepting `memberId` from the client.
- `fillWeekFromRota` and `clockIn` are check-then-insert with no unique constraint. Two concurrent calls create duplicate entries, and `approveWeek` would then approve both.
- The approval email's gross figure is computed from only the entries just approved, so it can differ from the payroll export for the same period.
- `approveSwap` moves the shift without re-running the scheduling rules at approval time.

## Not covered

- The running system: Vercel project settings, the database's pooler and backups, Mailbarrow's delivery behaviour, real traffic.
- The React Native app and which API fields its released versions depend on.
- Correctness of the award rates against the actual awards.