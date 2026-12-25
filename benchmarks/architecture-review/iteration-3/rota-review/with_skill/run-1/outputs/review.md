# Architecture review: Rota (web app and mobile REST API)

## Verdict

The overall shape suits a four-person team, but the two things the README says matter most are held up by convention, not by structure. Venue isolation depends on each action and handler remembering to call `requireMember`, and 15 of them don't. Payroll correctness depends on a second, older time-conversion helper that gets daylight-saving nights wrong, and on an export that recomputes from live data and keeps no copy of what was sent. Fix the access checks first: one of the gaps lets any signed-in staff member make themselves an owner.

## Basis

- **Depth:** I read everything (134 source files, about 10,000 lines) in one pass; nothing was sampled.
- **Git evidence:** 138 commits over 12 months were available and used.
- **Not run:** the app, the tests and the database. The daylight-saving defect was reproduced by re-running the helper's arithmetic in Node.
- **Not written:** no files; the repo is unchanged. I did not create a principles file because nobody was available to confirm the drivers.

Drivers applied, in order:

1. Staff never see or change another venue's rota or pay rates (README, "Two things matter more than anything else").
2. Payroll export numbers are right (same section).
3. Thursday/Friday publishing and Monday payroll are the peaks that must not break (README, CONTRIBUTING).
4. Old mobile app versions keep working for months, and their owner is on two days a week (README, CONTRIBUTING).

Principles applied, all from `CONTRIBUTING.md`:

- All database access goes through `src/server/`.
- Every mutation checks membership with `requireMember`.
- Input is validated with the shared zod schemas.

Assumptions, since nobody was available to ask:

- The `CONTRIBUTING.md` rules are still the target, not abandoned.
- `src/lib/time.ts` is the intended time helper and `src/server/timesheets/shift-times.ts` is a leftover. The history points that way: `time.ts` arrived on 2026-04-29, followed by four "Use the venue time helpers…" commits.
- No large growth is planned beyond the roughly 350 venues, so I raised no scale findings.
- Accountants treat a sent export as final, so a later silent change to its numbers is a problem.
- Migrations are run by hand with `npm run db:migrate`; nothing in the repo ties them to a deploy.

## Findings

### F1 · Any signed-in user can change another venue's data, and staff can make themselves owners (confidence: high)

**Evidence**
- 11 of the 31 venue-scoped server actions check only that a session exists, then call a service that updates by bare id:
  - `src/actions/rota.ts:63-91` (move, delete) and `:111-118` (publish)
  - `src/actions/staff.ts:31-40` (role)
  - `src/actions/pay-rates.ts:15-22` (hourly rate)
  - `src/actions/timesheets.ts:47-56` and `:86-93` (edit, reject)
  - `src/actions/swaps.ts:47-51` (accept as any member id)
  - `src/actions/availability.ts:22-26` and `:44-54`
  - `src/actions/venues.ts:57-61`
- 4 of the 7 mutating mobile handlers have the same gap:
  - `src/app/api/v1/shifts/[shiftId]/route.ts:14-60` (PATCH, DELETE)
  - `src/app/api/v1/timesheets/[timesheetId]/route.ts`
  - `src/app/api/v1/swaps/[swapId]/accept/route.ts`
- The services do not check either, for example `updateStaffMember` at `src/server/staff/service.ts:39-51` and `editTimesheet` at `src/server/timesheets/service.ts:82-98`.
- The team has been patching these one at a time: commits 3157e3d and a78d3e6 each added a single check. 3157e3d fixed `updateShiftAction` and left move and delete in the same file open.

**Why it matters**
- Driver 1. A staff member can post `updateStaffAction` with their own member id and `role: owner`, then open pay rates and payroll.
- Driver 2. Anyone can edit any timesheet, including an approved one, or set any hourly rate.
- The cause is structural: the check is the caller's job, and nothing fails when a caller forgets.

**Recommendation**
- Move authorisation to where the row is loaded. Service functions that take an entity id should also take the actor, load the row, check membership of that row's venue, and write with `where id = … and venue_id = …`.
- First step: add the missing check to the 15 call sites, following the pattern at `src/actions/rota.ts:48-50`. This is small and can ship before planning day.
- Then change the service signatures so the unguarded form no longer exists.
- Add one test that calls each action as a member of another venue.

**Cost / risk**
- Step one touches seven action files and three route files.
- Step two touches every service signature. It is mechanical, but it collides with F2's work, so do them together.

**Not verified**
- Whether any of this has been exploited. Ids are UUIDs, so an attacker needs one, but a user's own member id is handed to them by `/api/v1/me`.

### F2 · The mobile API is a second implementation of shift rules, and has already drifted (confidence: high)

**Evidence**
- Three handlers import `db` directly, against the `CONTRIBUTING.md` rule: `src/app/api/v1/shifts/route.ts`, `src/app/api/v1/shifts/[shiftId]/route.ts` and `src/app/api/v1/me/shifts/route.ts`.
- They carry their own schema and clash logic in `src/app/api/v1/shifts/validate.ts` instead of `src/server/shifts/service.ts` and `rules.ts`.
- `src/actions/rota.ts` and `src/app/api/v1/shifts/route.ts` changed together in 11 commits, 73% of the quieter file's changes. Six feature commits (for example 3dba259, 358d1be, 24d02d8) made the same edit on both sides.
- Where the double edit was missed, behaviour differs today:
  - Back-to-back shifts are allowed on web (5e9c824 touched only `rules.ts`) but refused by the API (`validate.ts:62` uses `<=`).
  - The 11-hour rest rule exists only on web.
  - The API PATCH has no 14-hour cap, no break check and no check that the new member belongs to the venue (`[shiftId]/route.ts:25-45`).
  - The API compares wall-clock minutes, while web uses daylight-saving-aware intervals.

**Why it matters**
- Drivers 3 and 4. Every scheduling rule costs two edits by two people, one of whom is in two days a week.
- A manager gets different answers on phone and web during the Thursday rush.
- PATCH lets a shift be assigned to another venue's member.

**Recommendation**
- Make the API handlers thin adapters over `createShift`, `updateShift`, `moveShift` and `deleteShift`, mapping `ShiftResult` to `problem()` responses. Keep `shiftBody` only as the wire format.
- First step: route POST through `createShift`, keeping the `in_the_past` check in the handler because web does not have it.
- Then add an ESLint `no-restricted-imports` rule for `@/db` outside `src/server`, `src/db` and `src/lib/auth`.

**Cost / risk**
- Four files, but API behaviour changes: rest breaches start being refused and back-to-back shifts start being accepted.
- Error codes must stay stable for old app versions, so the `clash` code needs to be kept. Kwame needs to be in the room for this one.

**Not verified**
- What the released mobile versions do with a new 422 code.

### F3 · A payroll export cannot be reproduced, and approved hours can change after it is sent (confidence: high on mechanism, medium on impact)

**Evidence**
- `buildPayrollExport` at `src/server/payroll/export.ts:25-67` computes from the current `venue_members.hourly_rate`, employment type and venue award every time it runs.
- `payroll_exports` stores only the period, the recipient and timestamps (`src/db/schema.ts:396-415`). It holds no totals and no file.
- Rates have no effective date; `updatePayRate` overwrites them (`src/server/staff/service.ts:54-61`).
- `editTimesheet` and `rejectTimesheet` have no status guard. An approved entry in an already-sent period can be edited and silently drops back to `submitted`. The UI hides the button (`src/components/timesheets/TimesheetTable.tsx:79`), but the server does not enforce it.
- Nothing marks a period as closed.

**Why it matters**
- Driver 2. If a rate is raised on Tuesday, last week's export re-run on Wednesday shows different pay from what the accountant received, and nobody can say which figures were sent.
- An entry approved after the Monday send is never flagged as missed.

**Recommendation**
- Treat a sent export as a record.
- First step: add the CSV text and gross total to the `payroll_exports` row at send and download time. This is one migration and two inserts.
- Then refuse edits to approved entries, or to entries inside an exported period, unless a manager explicitly reopens them.
- Add effective-dated rates only if mid-period rate changes turn out to be common. That is the fact that would change the answer.

**Cost / risk**
- Step one is additive. Step two changes what managers can do on Monday morning, so agree the reopen flow first.

**Not verified**
- How accountants handle corrections today.
- `sendPayrollExportAction` accepts any date range, while the download route insists on whole periods (see "Noticed in passing").

### F4 · Timesheets filled from the rota are an hour wrong on daylight-saving nights (confidence: high)

**Evidence**
- `src/server/timesheets/shift-times.ts:21-52` applies one UTC offset per calendar date, taken at 12:00 UTC.
- It is used by `fillWeekFromRota` (`src/server/timesheets/from-rota.ts`) and by clock-in snapping (`src/server/timesheets/service.ts:49`).
- `src/lib/time.ts` was written to fix exactly this, and rules, reminders, swaps and upcoming shifts were moved to it in commits f5087d5, a89d866, be79e45 and 8e8e5c4. Timesheets were not.
- Reproduced for Australia/Sydney:
  - A Saturday 22:00–06:00 shift on 3 October 2026 becomes a clock-out at 07:00, so 8 hours are paid where 7 elapse. `time.ts` gives 7.
  - A Sunday 00:00–01:00 shift on 4 October lands on Saturday 23:00, which is the wrong day rate.
- `shift-times.test.ts` has no changeover case.

**Why it matters**
- Driver 2. Bars with Saturday night shifts, at venues that fill timesheets from the rota, get wrong hours on two weekends a year, and those entries flow straight into the export.

**Recommendation**
- Reimplement `shiftClockTimes` with `spanToInterval` from `src/lib/time.ts`, then delete `offsetOnDate`, `dayStartUtc` and `venueDateOf`.
- First step: add the two failing changeover tests.
- The spring changeover (the first Sunday in April for Sydney, 4 April 2027) leaves time, but existing entries from 3–4 October 2026 may already be wrong and are worth a query.

**Cost / risk**
- One file and its test. Low risk.

**Not verified**
- Whether production holds affected rows.
- How the award intends a repeated or skipped hour to be paid; `time.ts` pays elapsed time.

### F5 · Rota and reminder emails can be lost or repeated with no trace, and the event bus adds machinery without preventing that (confidence: medium)

**Evidence**
- `src/server/notifications/on-rota-published.ts:54-65` starts each send without awaiting it. This was done on purpose in 7e39884 because publish took 20–30 seconds.
- `sendMail` has no timeout (`src/lib/mail/client.ts:42`).
- The reminder cron keeps no record of what was sent (`src/server/notifications/reminders.ts`), so a missed hour is never sent and a repeated call sends everything twice.
- `src/app/api/cron/reminders/route.ts` does not call `isCronRequest`, although the sibling route does. Anyone can trigger a reminder run.
- The event bus is 434 lines in six files serving two events with one subscriber each. Retry policies, per-subscriber dead letters, `only`, `counting` and `describeRegistrations` have no callers. It runs in-process, so it adds no durability.

**Why it matters**
- Driver 3. On a serverless host, work still running after the response is not guaranteed to finish, so on publish night some staff may never get the rota email, with only a possible warning in the logs.

**Recommendation**
- First step: add the cron check to the reminders route and wrap the sends in Next's `after()`, so the platform keeps the function alive.
- Then add a small `outbound_emails` table (recipient, kind, dedupe key, sent time) written in the publish transaction and drained by the existing cron. That gives retries and stops duplicate reminders.
- Stop extending the bus. Once the table exists, replace `publish()` with two direct calls and delete it.

**Cost / risk**
- Step one is two files. The table is one migration plus a drain function. Deleting the bus removes a tested module Dan wrote, so discuss it first.

**Not verified**
- I could not reach the Vercel or Next.js documentation from this sandbox. The statements about post-response execution and `after()` in Next 15.1 are from recall; check them against the deployed version.
- Mailbarrow's own retry behaviour.

## Suggested order

1. **F1 step one** this week. It is small and closes the owner-escalation hole.
2. **F4.** One file, and it corrects money.
3. **F2 together with F1 step two.** Both rework the same service signatures; doing the API first means the access check is fixed in one place for both clients.
4. **F3 step one** (store what was sent), then the edit lock once the reopen flow is agreed.
5. **F5.** The cron check can ride along with step 1; the outbox table can wait.

## Deliberately not recommending

- **Splitting the monolith or separating the API.** One deployable suits four developers; the median commit touches two modules.
- **A repository layer.** `src/server` already plays that role; the problem is the three files that bypass it.
- **Rewriting `src/lib/awards.ts`.** It is 904 lines, tested, and untouched in 12 months.
- **Replacing the simplified pay maths in the labour cost report.** `src/server/reports/summary.ts` says it is an approximation and does not feed payroll.
- **Queues, read replicas or caching.** Nothing in the repo points to load that needs them.
- **Standardising every date-fns-tz call onto `time.ts`.** Formatting an instant with the library is correct; only the hand-rolled offset code in F4 is wrong.

## Worth preserving

- `requireMember` returns "not found" instead of "forbidden", and pages call it consistently. Every page under `venues/[venueId]` does.
- Rules are pure functions with tests beside them (`rules.ts`, `eligibility.ts`, `planCopy`, `awards.ts`).
- Money is integer cents, and pay lines are each rounded once.
- The rota editor keeps its state in the URL, with no client store.
- Session and API tokens are stored as keyed hashes.
- The mobile handlers map explicit response fields, except the shifts handlers (see below).

## Noticed in passing

- `src/app/api/v1/shifts/route.ts:37` and `:105` return raw `shifts` rows, so a column rename becomes a mobile-breaking change, against the "never remove a field" rule.
- `sendPayrollExportAction` does not check `isWholePeriod`, so a partial period can be emailed.
- `acceptSwap` and `clockIn` check then write with no constraint behind them, so two simultaneous requests can both succeed.
- `timesheets.shift_id` has no unique index, so two concurrent "Fill from rota" runs could create duplicate entries that "Approve all" would then pay twice.
- `SESSION_SECRET` and `CRON_SECRET` fall back to dev defaults in production if unset (`src/lib/env.ts:7,11`).
- `getApiSession` writes `lastUsedAt` on every request.

## Not covered

- The running system: Vercel project settings, whether CI exists outside the repo (there is no workflow in it), how and when migrations are applied, logs and alerting.
- The React Native app and what its released versions tolerate.
- Mailbarrow's delivery guarantees.
- Whether the award rates in `awards.ts` match current Fair Work figures.