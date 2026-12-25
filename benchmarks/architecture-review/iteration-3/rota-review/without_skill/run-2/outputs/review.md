I read the whole repo, and the most likely thing to hurt you is authorisation: 11 server actions and 4 mobile API handlers change venue data after checking only that the caller is signed in, not that they belong to the venue or hold the role. Second is the payroll export, which is recomputed from live data every time and never stored. Everything below is from reading the code; I could not run the app or the tests (no `node_modules`, no database).

## 1. Permission checks are missing on a third of venue mutations

`CONTRIBUTING.md` says every mutation calls `requireMember`. Services in `src/server/` take bare ids and check nothing, so every forgotten check in an action or handler is an open door. Of the 30 venue-scoped server actions, 11 only call `getSession`:

| Where | What any signed-in user can do with an id |
|---|---|
| `src/actions/staff.ts:31` `updateStaffAction` | Set anyone's role, including making themselves owner |
| `src/actions/pay-rates.ts:15` `updatePayRateAction` | Change anyone's hourly rate |
| `src/actions/rota.ts:63`, `:84`, `:111` | Move or delete any shift; publish any venue's week |
| `src/actions/timesheets.ts:47`, `:86` | Edit or reject any timesheet entry |
| `src/actions/swaps.ts:47` | Accept a swap as any member (member id comes from the client) |
| `src/actions/availability.ts:22`, `:44` | Delete anyone's availability; approve or decline any leave request |
| `src/actions/venues.ts:56` | Delete any venue's public holiday |
| `src/app/api/v1/shifts/[shiftId]/route.ts:14`, `:51` | Edit or delete any shift with any mobile token |
| `src/app/api/v1/timesheets/[timesheetId]/route.ts:7` | Edit any timesheet entry |
| `src/app/api/v1/swaps/[swapId]/accept/route.ts:11` | Accept a swap as any member |

- **Worst case:** a staff member is handed their own member id (the login response and the swaps page both include it), so they can promote themselves to owner and read their venue's pay rates and payroll.
- **Across venues:** the only barrier is that the ids are UUIDs and hard to guess.
- **Reads look sound:** every page under `venues/[venueId]` and the payroll download call `requireMember`.
- **Also open:** `/api/cron/reminders` has no secret check (`expire-swaps` does), so anyone can trigger reminder emails to all staff.
- **Secrets:** `src/lib/env.ts` falls back to the dev `SESSION_SECRET` and `CRON_SECRET` in production if the variables are unset.

## 2. The payroll export is not a record of what people were paid

`buildPayrollExport` (`src/server/payroll/export.ts`) recomputes from current state each time, and `payroll_exports` stores only who sent which period and when.

- **History is re-priced:** pay uses the member's current rate, employment type and the venue's current award. A rate change today changes last month's export if anyone re-downloads it.
- **Nothing locks a sent period:** editing an approved entry sets it back to "submitted", so it silently drops out of a re-export. An entry approved after the export was sent never reaches the accountant unless someone resends the whole period.
- **Double pay is possible:** nothing stops two entries for the same work. `fillWeekFromRota` checks then inserts with no unique index on `timesheets.shift_id`. A clock-in that didn't link to its shift also gets a second entry when the week is filled from the rota. `approveWeek` then approves both.
- **You can't answer "what did we send?":** the CSV is not kept.

The award calculation itself is the best-tested code in the repo; the risk is in what feeds it.

## 3. Notifications can be lost without anyone knowing

- **Rota emails are not awaited:** `on-rota-published.ts:62` fires `void sendMail(...)`. On Vercel the function can be suspended once the response returns, so Thursday's emails may never be sent, and a dropped send leaves no log.
- **The bus is in-process:** it has no retry configured, and its dead-letter hook only logs. Approving a week sends one email per person in sequence inside the request; a timeout leaves entries approved and some staff not told.
- **Reminders keep no record of what was sent:** each hourly run covers "now + N hours". A late, skipped or repeated cron run means missed or duplicate reminders.

## 4. The mobile API is a second implementation

Three shift handlers import `db` directly, against your own rule, and carry their own rules in `src/app/api/v1/shifts/validate.ts`.

- **Rules differ from the web:** back-to-back shifts clash on mobile but are allowed on the web, mobile has no minimum-rest rule, and mobile refuses past shifts where the web doesn't.
- **Responses are raw table rows:** several handlers return them as-is, so a column rename breaks old app versions.

Its owner is on two days a week, which makes this drift hard to notice.

## 5. Nothing enforces the conventions

There is no CI config in the repo, and the tests cover only pure functions. No test touches a permission check or the database, which is how item 1 went unnoticed.

## What to fix first

1. **Now, before planning day:** add the missing checks to the 15 endpoints and the cron route. Each is a line or two, and this is a live exposure.
2. **First planned item:** make the omission impossible. Have service functions take the caller's membership and filter by venue id, add a lint rule banning `db` imports outside `src/server/`, and add one permission test per action and handler.
3. **Second:** payroll. Store the rows and CSV at send time, lock or flag sent periods, record rates with effective dates, and add the unique index on `timesheets.shift_id`.
4. **Third:** await the emails (or use Next's `after()`), and record sent reminders.
5. **Then:** move the mobile shift handlers onto the shared services.

I would not spend planning time on performance: 350 venues and 6,000 accounts is small for this design. I would also not extend the event bus; it has two subscribers and several unused parts.

## What I assumed

- The README is accurate about scale, hosting and the two priorities, and I ranked against those.
- No CI or deploy checks exist outside the repo (for example in Vercel or GitHub settings).
- Migrations are run by hand; nothing in the build runs them.
- The database sits behind a connection pooler (`prepare: false` suggests it); if not, five connections per serverless instance is a Thursday risk.
- I did not confirm the lost-email risk against production. Comparing Mailbarrow's "rota-published" counts with staff numbers for a recent publish would settle it.