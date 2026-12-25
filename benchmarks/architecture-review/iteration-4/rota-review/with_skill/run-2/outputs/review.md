# Architecture review: Rota (whole repo)

## Verdict

The overall shape suits a team of four and I would not restructure it. The problem is that both things the README says matter most are upheld by convention only, and the convention has gaps. Venue membership is checked action by action, and 11 of 30 venue-scoped server actions and 4 of 7 mutating mobile API handlers skip it. The payroll export is recalculated from live data each time, with no record of what was sent and no lock on what fed it.

Fix the membership gap first, and before planning day: any signed-in user can currently change a pay rate or make themselves an owner.

## Basis

I read every source file (about 10,000 lines, 134 files) and used 12 months of git history (138 commits). I changed no code.

**Drivers applied**, most important first:
1. Staff never see or change another venue's rota or pay rates (README).
2. Payroll export numbers are right (README).
3. The app stays usable through the Thursday/Friday and Monday peaks (inferred from the README and the "don't merge Thursday/Friday" rule).
4. Old mobile app versions keep working for months (CONTRIBUTING).
5. Four people can change any part (inferred).

**Assumptions**, since nobody was available to ask:
- Nothing outside the repo runs the checks or migrations on deploy; there is no CI config or build override in the repo.
- The mobile API is meant to enforce the same scheduling rules as the web editor.
- A sent payroll period is meant to be frozen, with corrections made by explicitly reopening it.
- Emails matter to venues, but less than drivers 1 and 2.
- There are no plans to grow the event bus into a queue.

I wrote these drivers, the principles and the open questions to `docs/architecture/principles.md` (uncommitted) so the team can correct them.

## Findings

### F1 · Any signed-in user can change pay rates, roles, shifts and timesheets at any venue — confidence: high

**Evidence**
- These actions check only `getSession()`, and their services filter by bare id:
  - `updatePayRateAction` (`src/actions/pay-rates.ts:15-27`)
  - `updateStaffAction`, which accepts `role: "owner"` (`src/actions/staff.ts:31-46`)
  - `moveShiftAction`, `deleteShiftAction`, `publishRotaAction` (`src/actions/rota.ts:63-91`, `111-127`)
  - `editTimesheetAction`, `rejectTimesheetAction` (`src/actions/timesheets.ts:47-61`, `86-98`)
  - `acceptSwapAction`, which takes `memberId` from the client (`src/actions/swaps.ts:47-56`)
  - `decideTimeOffAction`, `removeAvailabilityAction`, `removeHolidayAction`
- The mobile API has the same gap in `PATCH` and `DELETE /shifts/[shiftId]`, `PATCH /timesheets/[timesheetId]` and `POST /swaps/[swapId]/accept`.
- `/api/cron/reminders` does not check the cron secret; `expire-swaps` does.
- Nothing catches this elsewhere: there is no middleware, no row-level security, and no service takes the caller.
- History shows the gap being closed one action at a time: 9bdeeb3 (February), 36913e3 (June), eaade40 (October).

**Why it matters**
Drivers 1 and 2. Server actions are plain POST endpoints, so hiding a button does not protect them. A staff member knows their own member id from `/api/v1/me`, so they can raise their own rate or make themselves owner and then see every pay rate. Ids are random UUIDs, so cross-venue abuse needs a known id; someone who works at two competing venues has them.

**Recommendation**
1. This week, add `requireMember` or `apiMember` to the 15 entry points, using the pattern at `src/actions/rota.ts:47-50`. Take `memberId` from the session in the swap accept. Add `isCronRequest` to the reminders route.
2. Then make the check impossible to skip: mutating functions in `src/server/` take a `MemberContext` that only `requireMember`/`apiMember` can produce, and scope their `WHERE` by its venue. A missing check becomes a compile error.

**Cost / risk**
Step 1 is small diffs in 6 action files and 4 route files. Step 2 changes the signatures of about 15 service functions. Old mobile versions will see 403 where a call previously succeeded, which should only affect calls that were never legitimate.

**Not verified**
Whether any of this has been exploited.

### F2 · A sent payroll export cannot be reproduced, and what fed it can still change — confidence: high

**Evidence**
- `buildPayrollExport` reads the current hourly rate, employment type, award and holidays at the moment it runs (`src/server/payroll/export.ts:26-34`, `55`).
- `payroll_exports` stores the period, who and where, but no totals or file (`src/db/schema.ts:396-415`).
- `editTimesheet` has no status check, so an approved entry can be edited back to "submitted" after export (`src/server/timesheets/service.ts:82-98`). Only the UI hides the button (`src/components/timesheets/TimesheetTable.tsx:79`).
- The approval email computes gross from only the entries in that click, so daily and weekly overtime can differ from the export (`src/server/notifications/on-timesheets-approved.ts:32-40`).

**Why it matters**
Driver 2. Suppose a manager changes a rate on Wednesday. Re-downloading Monday's period now gives different numbers from the file the accountant paid from, and nothing shows which is which or that anything changed.

**Recommendation**
Freeze on send.
1. First step: refuse edits and rejections of approved entries in the service, and add the CSV text and totals as columns on `payroll_exports`.
2. Then stamp included timesheets with the export id, add an explicit manager "reopen", and flag "changed since export" on the payroll page.

If the team actually expects periods to be re-exported with new numbers, keep step 1's snapshot and skip the lock.

**Cost / risk**
One additive migration and about four files. The edit lock changes behaviour for managers who correct entries after approving them.

### F3 · "Fill from rota" and clock-in can create duplicate timesheet entries, which are paid twice — confidence: high on mechanism

**Evidence**
- `fillWeekFromRota` reads which shifts have entries, then inserts the rest, with no transaction and no constraint (`src/server/timesheets/from-rota.ts:39-66`).
- `timesheets_shift_idx` is not unique (`src/db/migrations/0002_timesheets.sql:26`).
- `clockIn` is the same check-then-insert (`src/server/timesheets/service.ts:27-60`).

**Why it matters**
Driver 2. Two managers on Monday morning, or one double submit, produce two "submitted" entries per shift. "Approve all submitted" approves both and the export pays both.

**Recommendation**
Add two partial unique indexes: one entry per `shift_id` where it is not null, and one open entry per member. Use `ON CONFLICT DO NOTHING` in the fill. First step: query production for existing duplicates.

**Cost / risk**
One migration and two small edits. The migration fails if duplicates already exist, so the data check has to come first.

**Not verified**
Whether duplicates exist in production.

### F4 · Scheduling rules and time conversion each exist twice, and the copies have drifted — confidence: high

**Evidence**
- The mobile shift handlers write to `db` directly with their own clash check (`src/app/api/v1/shifts/route.ts:57-103`, `[shiftId]/route.ts:22-45`, `validate.ts:57-65`).
- That copy differs from the web rules in three ways:
  - It rejects back-to-back shifts, which the web allows.
  - It has no eleven-hour rest rule.
  - `PATCH` never checks that the new person belongs to the venue.
- Both rule changes (0a3322d and 7844187) touched only `src/server/shifts/rules.ts`.
- `src/actions/rota.ts` and the API route changed together in 11 commits, by all four authors.
- `src/server/timesheets/shift-times.ts` converts times its own way, not through `src/lib/time.ts`. I ran both on an 18:00–03:00 Saturday shift in Sydney:

| Night | `lib/time` | `shift-times` |
|---|---|---|
| Clocks go forward (3–4 Oct 2026) | 480 min | 540 min |
| Clocks go back (4–5 Apr 2026) | 600 min | 540 min |

**Why it matters**
Drivers 2 and 5. The same manager gets different answers on phone and web. "Fill from rota" writes an hour too many or too few for overnight shifts twice a year, straight into payroll. Every rota change costs two edits, one of them in code owned by someone in two days a week.

**Recommendation**
- Have the API handlers call `createShift`, `updateShift` and `deleteShift` in `src/server/shifts/service.ts`, keeping their own JSON parsing and mapping results to `problem()`. First step: `DELETE` and `PATCH`, done together with F1.
- Replace `shiftClockTimes` with `spanToInterval` from `lib/time`.
- While there, map shift responses explicitly; the shift and swap handlers currently return raw table rows, so a column rename would break old apps.

**Cost / risk**
About five files. The app will start receiving rest-rule refusals, so Kwame needs to confirm how old versions display an unknown error code.

### F5 · Nothing automated stands between a merge and production — confidence: medium

**Evidence**
- Merging to `main` deploys (`CONTRIBUTING.md:12`).
- There is no CI configuration in the repo.
- `build` is `next build`, and migrations are a separate manual `npm run db:migrate` (`package.json:7`, `14`).
- All 16 test files cover pure functions. The service layer, where F1 to F3 live, has no tests.

**Why it matters**
Drivers 1 to 3. A schema-changing merge runs new code against the old schema until someone migrates by hand. The membership rule has neither a type nor a test behind it.

**Recommendation**
1. First step: a CI job running typecheck, test and lint on every pull request.
2. Run migrations as part of the production deploy, and adopt an additive-only migration rule so the previous deploy keeps working.
3. Add one small database-backed test suite for membership scoping and the payroll export only. This deliberately amends the "tests need no database" principle for the two top drivers.

**Cost / risk**
CI config, one build-step change, a test database in CI.

**Not verified**
Vercel project settings and any CI on the git host.

### F6 · Emails are sent inline with no timeout, retry or record, while the event bus's retry machinery sits unused — confidence: medium

**Evidence**
- `sendMail` has no timeout (`src/lib/mail/client.ts:42`).
- "Approve all" awaits one send per person in sequence inside the manager's request (`src/server/timesheets/service.ts:161-170`). This is the same pattern that commit 201f215 says took 20 to 30 seconds on publish.
- Publish now fires sends un-awaited (`src/server/notifications/on-rota-published.ts:62`).
- Reminders keep no "sent" record, and their window is anchored to the invocation time (`src/server/notifications/reminders.ts:32-33`).
- `src/server/events/` carries two events and two subscribers. No subscriber sets a retry policy, and `QUICK_RETRY`, `only`, `counting` and `describeRegistrations` have no callers.
- Four email templates are never sent: timesheet rejected, swap requested, swap decided and time off decided.

**Why it matters**
Driver 3. A slow mail provider on Monday morning hangs approvals after the database has already committed. A missed or repeated cron run silently skips or repeats reminders.

**Recommendation**
1. First step: add a timeout to `sendMail`.
2. Then add an `outbound_emails` table, written alongside the in-app notification and drained by a cron route with retries.
3. Do not extend the bus. Trim the unused parts when next touching it.

**Cost / risk**
One table, one cron route, four call sites.

**Not verified**
Whether un-awaited sends are actually dropped on Vercel after the response. I could not reach current Next.js or Vercel documentation from here, so check before relying on that part.

## Suggested order

1. **F1 step 1** now. It is small and it is the live exposure.
2. **F5 step 1** (CI). It is cheap and protects every later change.
3. **F3**, then **F2**. Check for duplicates first; both then share one migration window, outside Thursday/Friday.
4. **F1 step 2 together with F4.** Both rewrite the same service signatures and API handlers, so do them once.
5. **F6** last.

## Deliberately not recommending

- **Splitting the mobile API into its own service.** One deployable is right for four people; the problem is duplicated rules, not co-location.
- **A message broker or job queue.** A table and the existing cron cover the need.
- **Moving award tables into the database.** `src/lib/awards.ts` is stable and well tested, with no commits in 12 months.
- **Unifying the labour cost report with payroll pay.** The simplification is documented and intentional.
- **A client-side store or a repository layer.** Neither solves a problem found here.

## Worth preserving

- The read side is consistently gated: every venue page and every API `GET` checks membership, and `requireMember` answers 404 rather than revealing a venue.
- Rules are pure functions with tests beside them (awards, scheduling rules, swap eligibility, pay periods).
- `src/lib/time.ts` handles clock changes correctly; finish moving everything onto it.
- Integer cents throughout, hashed session and API tokens, and the CSV formula guard.

## Noticed in passing

- `src/server/staff/invites.ts:41-44`: re-inviting an existing member overwrites their role, so a manager can demote an owner to staff and bypass the last-owner check.
- `src/lib/env.ts:7`, `11`: `SESSION_SECRET` and `CRON_SECRET` fall back to development defaults silently if unset in production.
- `src/server/swaps/service.ts:72`, `98-102`: two people accepting the same swap both succeed and the last one wins; approval does not re-run the scheduling rules.
- `src/actions/payroll.ts:13`: sending accepts any date range, while the download route insists on a whole pay period.

## Not covered

- The mobile app repository, Vercel project settings, the production database and Mailbarrow's behaviour.
- Claude's project memory, which was not readable in this session, so no earlier preferences were applied.