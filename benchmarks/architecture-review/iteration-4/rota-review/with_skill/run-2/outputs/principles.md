# Architecture principles: Rota

Maintained by architecture-review. Edit freely; later reviews read this first.

Nothing here has been confirmed by the team yet. Entries are labelled
"stated" (written in README.md or CONTRIBUTING.md), "inferred" (read from the
code or git history) or "assumed" (a guess made on 2026-12-25 because nobody
was available to ask). Correct anything that is wrong.

## Context
Staff scheduling for cafés, bars and restaurants: rota, swaps, timesheets and
a payroll export. About 350 venues and 6,000 staff accounts in Australia and
New Zealand. One Next.js application on Vercel with one PostgreSQL database;
it also serves the REST API for a separate mobile app. Four developers, one of
them a part-time contractor who owns the mobile app and `/api/v1`. Load peaks
Thursday and Friday (rota building and publishing) and Monday morning
(timesheet approval and payroll export).

## Drivers (most important first)
1. Staff never see, and cannot change, another venue's rota or pay rates.
   (stated, README.md "Two things matter more than anything else"; "cannot
   change" is assumed to be part of the same promise)
2. The numbers in the payroll export are right, because people are paid from
   it. (stated, README.md)
3. The app stays usable through the Thursday/Friday and Monday peaks.
   (inferred: README.md describes the peaks; CONTRIBUTING.md asks people not
   to merge on Thursday and Friday afternoons)
4. Old versions of the mobile app keep working for months. (stated,
   CONTRIBUTING.md "API for the mobile app")
5. A team of four can change any part without a specialist. (inferred from
   team size and from two of four developers working across everything)

## Principles
- All database access goes through `src/server/`; pages, components, actions
  and route handlers never import `db`. Source: stated, CONTRIBUTING.md. Seen
  in all 10 action files and all pages; broken by 3 of 11 `/api/v1` route files
  (`shifts/route.ts`, `shifts/[shiftId]/route.ts`, `me/shifts/route.ts`).
- Every mutation checks venue membership with `requireMember` (or `apiMember`
  for the API) at the lowest role allowed. Source: stated, CONTRIBUTING.md.
  As of 2026-12-25, 11 of 30 venue-scoped server actions and 4 of 7 mutating
  API handlers do not.
- Input is validated with a zod schema before it reaches a service.
  Source: stated; seen throughout.
- Logic worth testing is written as pure functions; tests need no database.
  Source: stated, CONTRIBUTING.md; all 16 test files follow it.
- Money is integer cents. A shift is a venue-local date plus minutes; a
  timesheet is a pair of UTC instants. Source: stated; seen throughout.
- Conversion between venue-local time and UTC goes through `src/lib/time.ts`.
  Source: inferred from five commits in April and May 2026 that moved
  scheduling rules, upcoming shifts, swap eligibility and reminders onto it.
  Not yet followed by `src/server/timesheets/shift-times.ts` or the API.
- `/api/v1` responses only gain fields; nothing is removed or renamed.
  Source: stated, CONTRIBUTING.md.
- No client-side store; the URL holds the week and filters, with optimistic
  updates over server actions. Source: stated, README.md; seen in the rota
  editor.

## Accepted trade-offs
- One deployable and one database for the web app and the mobile API.
  (assumed acceptable at this size)
- Award rules live in code (`src/lib/awards.ts`) and change by deploy.
  (inferred: stable, well tested, no commits in the last 12 months)
- The labour cost report uses day loadings only and leaves time-of-day
  loadings, overtime and allowances to payroll. (stated in
  `src/server/reports/summary.ts`)

## Not worth reviewing
- Nothing excluded yet.

## Open questions
- Does anything outside this repo run the checks or the migrations on deploy
  (a Vercel build command, CI on the git host)? (assumed no)
- Should the mobile API enforce the same scheduling rules as the web editor,
  including eleven hours' rest and back-to-back shifts? (assumed yes)
- Once a payroll export has been sent, is the period meant to be frozen, with
  corrections made by explicitly reopening it? (assumed yes)
- Do venues depend on the emails (rota published, reminders, approvals), or
  is the in-app notification enough? (assumed the emails matter, but less
  than drivers 1 and 2)
- Is the event bus meant to grow into something larger, such as a queue?
  (assumed no)
