# Architecture review: Rota

**Verdict:** the architecture is sound, but the venue permission check is opt-in and 15 write paths skip it. Fix that first; after it, the biggest risk is that payroll is recomputed from live data with nothing frozen. Load is not a concern at 350 venues.

I read the code but could not run anything (dependencies aren't installed), so the findings are from reading, not from exploiting a running app.

## 1. Venue authorization is opt-in, and 15 write paths skip it

Each action or handler has to remember to call `requireMember` / `apiMember`, and the services in `src/server/` trust whatever id they are given. These paths only check that someone is signed in:

| Area | Unguarded paths | What any signed-in user can do |
|---|---|---|
| Staff and pay | `updateStaffAction`, `updatePayRateAction` | Set any member's role (including making themselves owner) or pay rate |
| Rota (web) | `moveShiftAction`, `deleteShiftAction`, `publishRotaAction` | Move, delete or publish any venue's shifts |
| Rota (mobile) | `PATCH` and `DELETE /api/v1/shifts/[shiftId]` | The same, and `PATCH` returns the shift row for any id |
| Timesheets | `editTimesheetAction`, `rejectTimesheetAction`, `PATCH /api/v1/timesheets/[timesheetId]` | Rewrite or reject anyone's hours, including approved ones |
| Swaps | `acceptSwapAction`, `POST /api/v1/swaps/[swapId]/accept` | Accept a swap as any member; `memberId` comes from the client |
| Other | `decideTimeOffAction`, `removeHolidayAction`, `removeAvailabilityAction` | Approve leave, or delete holidays and availability, at any venue |

- **Reach:** ids are random UUIDs, so cross-venue attacks need an id. Within a venue, staff see member and shift ids through the mobile API, so self-promotion to owner is the realistic route to pay rates and payroll.
- **Cron:** `/api/cron/reminders` has no secret check at all (`expire-swaps` does), so anyone can trigger reminder emails.
- **Secrets:** `SESSION_SECRET` and `CRON_SECRET` fall back to the dev values from `.env.example` if unset in production (`src/lib/env.ts`).
- **Recurrence:** commit `c9af077` fixed one instance of this in June and the pattern remained, so patching the 15 will not stop the sixteenth.

**Fix:** patch the 15 now. Then make the check structural: services take the caller's membership and scope every query by `venue_id`, so a forgotten check fails to compile or returns nothing.

## 2. Payroll numbers are not frozen and not protected from duplicates

- **Recomputed from live data:** `buildPayrollExport` uses the member's current rate, employment type and contracted hours, the venue's current award, and current holidays. Change any of them and past periods change.
- **No record of what was sent:** `payroll_exports` stores who and when, not the figures or the file.
- **Approved entries are editable:** the UI hides the Edit button, but `editTimesheet` has no status check. An edit silently drops the entry back to "submitted" and out of the export.
- **Duplicates get paid twice:**
  - Clock-in is check-then-insert with no unique index, so a retried mobile request can open two entries.
  - Two concurrent "Fill from rota" runs can create two entries for the same shift.
- **Send is looser than download:** the download route requires a whole pay period; `sendPayrollExportAction` accepts any date range and can be sent twice.

**Fix:** store the rows and CSV with each export, lock a period's entries once it is sent, copy the rate onto the entry at approval, and add the two unique indexes.

## 3. The mobile API is a second implementation of shift rules

The shift handlers under `src/app/api/v1/shifts/` write to the database directly with their own `validate.ts` instead of calling `src/server/shifts/service.ts`. They have already drifted:

- Mobile rejects back-to-back shifts that the web allows.
- Mobile has no 11-hour rest rule.
- Mobile compares wall-clock minutes instead of using the daylight-saving-aware helpers.
- `PATCH` does not check that the new member belongs to the venue.

Rule changes land in `rules.ts`; the mobile handlers are looked after by a two-day-a-week contractor. Moving the handlers onto the services fixes this and falls out of the structural fix in 1.

## 4. Notification delivery is best-effort

- **Rota emails:** sent with `void sendMail(...)` after the publish action returns. On Vercel the function can be frozen before they go, on the busiest day of the week.
- **Approval emails:** awaited one per person inside the manager's request, with no retry.
- **The event bus:** it has retry, dead-letter and middleware machinery, but neither subscriber uses retry. Turning it on would duplicate in-app notifications, because the handlers are not idempotent.
- **Reminders:** nothing records which were sent, so a failed, late or duplicated hourly run means missed or doubled emails. The run loops every venue serially inside a 60-second limit.

**Fix:** an outbox table (one row per message, with a sent timestamp) drained by cron. I would not invest further in the bus.

## 5. The safety net stops at pure functions

Tests cover awards, rules and time helpers well. Nothing tests actions, handlers, queries or permissions, and there is no CI config in the repo. Findings 1 and 2 are exactly what that leaves uncovered.

## Suggested order

1. **This week:** patch the 15 paths, authenticate the reminders cron, and make secrets fail closed in production.
2. **Next:** structural venue scoping in services, with the mobile handlers moved onto them. Add database-backed tests for "non-member gets nothing" on every action and route.
3. **Then:** payroll snapshot, period lock and unique indexes.
4. **Later:** notification outbox.

## Leave alone

- The award engine, which is pure, table-driven and well tested.
- The time model of local date plus minutes, and integer cents for money.
- Token hashing and password storage.
- The pages → actions → services layering.

## Smaller items

- "Inviting" an existing user's email overwrites their role, so a manager can demote an owner to staff (`src/server/staff/invites.ts`).
- There is no login rate limit.
- Mobile tokens never expire.
- Approving a swap does not re-run the scheduling rules.

## What I assumed

- Production matches the README: Vercel serverless, one Postgres. I don't know whether a connection pooler sits in front of it.
- CI and monitoring don't exist elsewhere. If they do, finding 5 softens.
- I haven't seen the mobile app, incident history, or how accountants use re-sent exports.
- I did not check the award rates against the real awards.