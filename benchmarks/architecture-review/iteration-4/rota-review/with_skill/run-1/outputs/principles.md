# Architecture principles: Rota

Maintained by architecture-review. Edit freely; later reviews read this first.

Nothing here has been confirmed by the team yet. Entries are marked *stated*
(written in README.md or CONTRIBUTING.md), *inferred* (read from the code and
history) or *assumed* (a question nobody was available to answer, 2026-12-25).

## Context
Staff scheduling for cafés, bars and restaurants: web app plus the REST API for
a separate React Native app. About 350 venues and 6,000 staff accounts, mostly
Australia and New Zealand. One Next.js app on Vercel (Sydney), one PostgreSQL
database, Mailbarrow for email. Four developers, one of them a two-day-a-week
contractor who owns the mobile app and `/api/v1`. Peaks: Thursday and Friday
(building and publishing rotas), Monday morning (approving timesheets, payroll
export).

## Drivers (most important first)
1. Staff never see another venue's rota or pay rates. (stated, README)
2. The payroll export is what people are paid from; its numbers are right.
   (stated, README)
3. Old versions of the mobile app keep working for months: `/api/v1` responses
   only gain fields. (stated, CONTRIBUTING)
4. Staff find out about their shifts: rota-published and reminder messages
   arrive. (inferred from the notification code; rank assumed)
5. A team of four can change scheduling and pay rules in one place.
   (inferred from CONTRIBUTING's "where code goes")

## Principles
- All database access goes through `src/server/`; pages, components, actions
  and route handlers never import `db`. Source: stated, CONTRIBUTING. Held by
  all pages, components and actions; broken by 3 of 14 files under
  `src/app/api/` (the mobile shift handlers).
- Every mutation checks venue membership with `requireMember` (or `apiMember`
  for the mobile API), with the lowest role allowed. Source: stated,
  CONTRIBUTING. Held by all 13 venue pages; missing from 11 of 30
  venue-scoped actions and 4 of 7 mutating `/api/v1` handlers.
- Input is validated with a zod schema from `src/lib/validation/` before it
  reaches a service. Source: stated. The mobile shift handlers use their own
  schema in `src/app/api/v1/shifts/validate.ts`.
- Server actions return an `ActionResult` and do not throw for user errors.
  Source: stated.
- `src/lib/` does not import from `src/server/`; `src/lib/auth` is the only
  code there that reads the database. Source: stated; holds.
- Money is integer cents. A shift is a venue-local date plus minutes; a
  timesheet is a pair of UTC timestamps. Source: stated; holds.
- Logic worth testing is written as pure functions so tests need no database.
  Source: stated; holds (16 test files, none touching the database).
- No client-side store in the rota editor: URL parameters plus optimistic
  updates. Source: stated, README; holds.

## Accepted trade-offs
- One Next.js deployment serves the web app, the mobile API and the cron
  routes, on one database. Source: inferred; nothing in the team or scale
  calls for splitting it.
- The labour cost report uses a simplified cost (day loading only), separate
  from payroll. Source: comment in `src/server/reports/summary.ts`.

## Not worth reviewing
- Nothing excluded yet.

## Open questions
- Should the mobile shift editor enforce the same scheduling rules as the web
  editor (rest period, back-to-back shifts)? (assumed yes; the differences
  are drift)
- Once a payroll export has been sent, is the period meant to be frozen?
  (assumed: the sent figures must be reproducible and later changes visible)
- Is a rota-published email or reminder that never arrives a real problem, or
  are the in-app notification and the phone's local alert enough? (assumed it
  matters, below drivers 1 to 3)
- How do migrations reach production, and do the checks run anywhere
  automatically? Nothing in the repo shows either. (assumed by hand)
