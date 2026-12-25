# Architecture review: Rota (whole repo)

## Verdict

The shape is right for a team of four: one Next.js app, one database, thin actions over services, pure-function rules with tests. What will hurt you is that the venue-membership check behind your first stated priority lives only in each entry point, and 15 of 37 mutating entry points skip it. Today any signed-in staff member's token can delete any shift through the mobile API, and the pay-rate and role actions check only that someone is signed in. Fix those handlers before planning day, not after it; the planning question is how to stop the gap reopening.

## Basis

- **Depth:** read it all — about 10,000 lines of source, every component, plus 195 commits of history (138 in the last 12 months).
- **Drivers applied**, in order:
  1. Staff never see another venue's rota or pay rates (README).
  2. The payroll export numbers are right (README).
  3. Old mobile app versions keep working for months (CONTRIBUTING).
  4. Staff are told about their shifts (my inference).
  5. Four people can change a rule in one place (my inference).
- **Assumptions**, since nobody was there to ask:
  - The mobile shift editor is meant to enforce the same rules as the web editor.
  - A sent payroll export should be reproducible, and later changes visible.
  - A lost rota email or reminder matters, but less than drivers 1–3.
  - Migrations reach production by hand, and there is no CI outside the repo.
- **Not run:** I executed nothing — no tests, no app. I had no network access, so claims about Next.js and Vercel behaviour are from memory and marked as such.
- **Principles file:** I wrote the drivers, principles and open questions to `docs/architecture/principles.md` (uncommitted). Every entry is marked stated, inferred or assumed, so the team can correct it.

## Findings

### F1 · Any signed-in user can change another venue's shifts, pay rates and roles — confidence: high

**Evidence**
- Services take a bare id and filter on it alone, for example `deleteShift` (`src/server/shifts/service.ts:141`), `updatePayRate` and `updateStaffMember` (`src/server/staff/service.ts:39-61`), and `editTimesheet` (`src/server/timesheets/service.ts:82`). The membership check is left to each caller.
- 11 of 30 venue-scoped actions check only `getSession()`:

  | File | Actions missing the check |
  |---|---|
  | `src/actions/rota.ts` | `moveShiftAction`, `deleteShiftAction`, `publishRotaAction` |
  | `src/actions/pay-rates.ts` | `updatePayRateAction` |
  | `src/actions/staff.ts` | `updateStaffAction` (also skips `assignableRoles`) |
  | `src/actions/timesheets.ts` | `editTimesheetAction`, `rejectTimesheetAction` |
  | `src/actions/swaps.ts` | `acceptSwapAction` (trusts a client-supplied `memberId`) |
  | `src/actions/availability.ts` | `removeAvailabilityAction`, `decideTimeOffAction` |
  | `src/actions/venues.ts` | `removeHolidayAction` |

- 4 of 7 mutating `/api/v1` handlers never call `apiMember`: PATCH and DELETE in `src/app/api/v1/shifts/[shiftId]/route.ts`, `swaps/[swapId]/accept/route.ts`, and `timesheets/[timesheetId]/route.ts`.
- This has been patched one handler at a time before: commits 36913e3 "Check venue membership when approving a timesheet" and eaade40 "Check venue membership when removing a staff member".

**Why it matters**
- Drivers 1 and 2. A staff member can send `updateStaffAction` with their own member id and `role: owner`, then open the pay-rates page.
- Anyone can re-open an approved timesheet or change a rate that feeds the export.
- Reads are sound: all 13 venue pages and every API GET check membership.
- Cross-venue writes need a UUID from the other venue; within a venue the ids are handed to every member by the API.

**Recommendation**
- First step, this week: add `requireMember` / `apiMember` to the 15 handlers. Load the row, then check its `venueId`, as `approveTimesheetAction` already does.
- Then make the check impossible to forget: service functions take the venue id (or the `MemberContext`) and put `venue_id` in the `WHERE`, one feature per PR.
- Add one database-backed test that calls every action and handler as a member of a different venue and expects a refusal. This is the one place where the "tests need no database" rule should give way.

**Cost / risk**
- The hotfix is about 12 files.
- The signature change touches every service and its callers, but is mechanical.
- The test needs a Postgres in the test run, which you don't have today.

**Not verified**
- Whether a staff browser can obtain the action ids for manager-only actions. From memory, Next's guidance is to treat server actions as public endpoints. The four API handlers need nothing but a valid token.

### F2 · A payroll export cannot be reproduced after it is sent, and nothing stops the period changing — confidence: high on mechanism

**Evidence**
- `buildPayrollExport` (`src/server/payroll/export.ts:25`) recomputes from live data on every call: current timesheets, current `hourlyRate`, current award, current holidays.
- `payroll_exports` stores who, when and where it was sent, but no figures (`src/db/schema.ts:396-415`).
- `editTimesheet` and `rejectTimesheet` have no status guard, so an approved, exported entry goes back to `submitted` (`src/server/timesheets/service.ts:82-98, 175`).
- There is one `hourly_rate` per member with no effective date.

**Why it matters**
- Driver 2. A manager sends Monday's export, then on Tuesday a rate is corrected or an entry is edited.
- The payroll page and a re-download now show different numbers from the accountant's copy, and nothing records what was sent.
- An entry approved after the send is missed until someone re-sends the whole period.

**Recommendation**
- First step: when sending, store each person's line (minutes by type, rate, gross) and the period total alongside the `payroll_exports` row.
- Stamp the included timesheets with the export id.
- Refuse edits to stamped entries unless a manager explicitly reopens them.
- Show "changed since last export" on the payroll page.
- Skip rate history; the snapshot covers it. I'd change that only if accountants ask for back-pay calculations.

**Cost / risk**
- One migration (a lines table and a nullable column on `timesheets`), plus `send.ts`, the two service guards and the payroll page.
- The mobile timesheet PATCH needs a new 409 response, so Kwame should review.

**Not verified**
- How accountants treat a second export for the same period.

### F3 · The mobile shift editor is a second implementation with different rules, and its responses are raw table rows — confidence: high

**Evidence**
- `src/app/api/v1/shifts/route.ts` and `[shiftId]/route.ts` import `db` and insert/update shifts directly, with their own schema and clash check in `validate.ts`. These are 2 of the 3 files under `src/app/api/` that break the "never import `db`" rule; the third, `me/shifts/route.ts`, only reads.
- The rules have drifted:
  - Mobile refuses back-to-back shifts (`validate.ts:62` uses `<=`); web allows them since 0a3322d.
  - Mobile has no 11-hour rest rule; 7844187 added it to the web path only.
  - PATCH never checks that the new `memberId` belongs to the venue, nor the 14-hour cap.
- `src/actions/rota.ts` and the API shifts route changed together in 11 commits (73%).
- Responses return `rows`, `created`, `updated` and `result.swap` as selected, so column names are the API contract.

**Why it matters**
- Driver 5: every scheduling rule has to be written twice, and the second copy belongs to someone in two days a week.
- Driver 3: renaming a column in `schema.ts` silently breaks app versions that stay in use for months.

**Recommendation**
- First step: point POST, PATCH and DELETE at `createShift` / `updateShift` / `deleteShift`, with a small adapter from the mobile body and `Violation` mapped to the existing 409/422 codes.
- Map responses field by field, as `venues/[venueId]/rota/route.ts` already does.
- Keep `startsInPast` by moving it into the service or dropping it, your call with Kwame.
- Delete `findClash`.

**Cost / risk**
- Three route files and one deleted module.
- Mobile users will start seeing rest-rule refusals and stop seeing back-to-back refusals; check the app shows the 422 message.
- This also closes the API half of F1 once services are venue-scoped.

### F4 · Rota emails and reminders can be lost with no record, and the event bus adds nothing to prevent it — confidence: medium

**Evidence**
- `src/server/notifications/on-rota-published.ts:62` fires `void sendMail(...)` per member and returns.
- `sendMail` has no timeout (`src/lib/mail/client.ts:42`).
- Neither subscriber is registered with a retry policy (`src/server/events/registry.ts:26-27`), so the bus's retry and dead-letter code ends in a log line. `QUICK_RETRY`, `only`, `counting` and `describeRegistrations` are never used.
- `approveWeek` awaits one publish per person, each sending mail inside the request (`src/server/timesheets/service.ts:161`).
- Reminders keep no "sent" record (`src/server/notifications/reminders.ts`), so a failed or timed-out hourly run loses that hour, and a repeated run sends duplicates.

**Why it matters**
- Driver 4, at the Thursday peak. Publishing returns while the sends are still in flight; if the function is suspended, or Mailbarrow is slow, staff get no email and nobody knows which ones.
- On Monday a slow mail provider slows "approve week" for every manager.

**Recommendation**
- First step: add `AbortSignal.timeout` to `sendMail`, and run the rota sends with `Promise.allSettled` after the response, via Next's `after()`. Check it against the installed 15.x docs first.
- Then add a small `email_deliveries` table (recipient, kind, subject id, status, unique on kind + subject). Subscribers insert rows and the existing cron drains them with retries; reminders get idempotency from the unique key.
- Replace the bus with two direct calls. It is about 430 lines for two one-to-one subscribers, and being in-process it cannot give durability.

**Cost / risk**
- Step one is two files.
- The table is one migration plus changes to the three senders and one cron route.
- No new infrastructure.

**Not verified**
- What Vercel does with un-awaited promises after a server action responds.
- Whether the mobile app's local alerts already cover reminders.

### F5 · Nothing in the repo ties migrations or checks to the deploy — confidence: medium

**Evidence**
- CONTRIBUTING says merging to `main` deploys to production.
- `build` is `next build` only, `vercel.json` has no build command, and `db:migrate` is a manual script.
- There is no CI configuration in the repo.
- The eight migrations are forward-only.

**Why it matters**
- A merge with a schema change ships code that expects columns which exist only once someone has run the migration against production.
- A Vercel rollback restores code but not schema.
- The three checks depend on each author remembering.

**Recommendation**
- First step: add a CI workflow that runs typecheck, tests and lint on pull requests.
- Run `db:migrate` as a deploy step before the new build goes live.
- Adopt "add a column in one release, use it in the next" as a written rule.

**Cost / risk**
- One workflow file and one build setting.
- Migrations then run unattended, so they need to be additive.

**Not verified**
- Vercel project settings and any CI outside the repo. If either already does this, drop the finding.

## Suggested order

1. **F1 hotfix** (the 15 handlers) now. It is a live hole and needs no design.
2. **F3** next: one shift implementation makes the venue-scoped service signatures in F1 a single change instead of two.
3. **F1 structural change and the isolation test**, which needs the CI from F5 to be worth having.
4. **F2**, before the next award or rate change, with the edit guards first.
5. **F4** step one whenever convenient; the deliveries table when someone has a quiet week.

## Deliberately not recommending

- **Splitting the mobile API into its own service:** one deploy and one database suit four people. The problem is duplicated logic, not co-location.
- **A queue or worker platform for email:** a Postgres table and the cron you already have are enough at 350 venues.
- **A client-side store for the rota editor:** URL state plus optimistic updates is working and is Sofia's stated design.
- **Breaking up `src/lib/awards.ts` (904 lines):** it is tested and has had no commits in 12 months.
- **Unifying the labour report's simplified cost with payroll:** the difference is deliberate and documented in `src/server/reports/summary.ts`.
- **A repository layer over Drizzle:** the services already are that layer.

## Worth preserving

- Scheduling, pay, period and copy-week logic as pure functions with tests next to them (`rules.ts`, `awards.ts`, `periods.ts`, `planCopy`).
- Integer cents throughout; venue-local date plus minutes for shifts; the DST-aware helpers in `src/lib/time.ts`.
- `requireMember` answering 404 rather than 403, and every venue page calling it.
- Tokens stored as keyed hashes; sessions looked up once per request.
- The hand-mapped API responses in the rota, timesheets and `me` handlers. These are the model for F3.

## Noticed in passing

- `/api/cron/reminders` has no `isCronRequest` check (the swaps cron has one), so anyone can trigger reminder emails.
- `src/lib/env.ts:7,11` defaults `SESSION_SECRET` and `CRON_SECRET` to the local-dev values in every environment. A missing production variable fails silently into a known secret.
- Weekly overtime is counted only within the entries passed in. A pay period that doesn't align with the venue's week start splits a week and can under-count overtime (`src/lib/awards.ts:700-715`). The approval email's gross has the same blind spot.
- Four email templates (swap requested, swap decided, time off decided, timesheet rejected) and five of seven notification kinds are never used, so staff aren't told about those decisions.
- Clock-in and swap acceptance are check-then-write with no constraint behind them, so two quick requests can double clock-in or overwrite an acceptance.

## Not covered

- The mobile app repository, and how it handles new error codes.
- Vercel project settings, the production database setup and connection pooling.
- Production logs or timings.