# Architecture principles: Rota

Maintained by architecture-review. Edit freely; later reviews read this first.
Nothing here has been confirmed by the team yet: entries are either stated in
the README or CONTRIBUTING.md, or inferred from the code on 2026-12-25.

## Context
Staff scheduling for cafés, bars and restaurants in Australia and New Zealand:
rota, swaps, clock-in, timesheets and a payroll export. About 350 venues and
6,000 staff accounts. One Next.js application on Vercel with PostgreSQL, plus a
REST API for a mobile app that lives in another repository. Four developers,
one of them a two-day-a-week contractor who owns the mobile app and `/api/v1`.

## Drivers (most important first)
1. Staff never see another venue's rota or pay rates. (stated, README)
2. The payroll export is what people are paid from; its numbers are right.
   (stated, README)
3. Publishing and editing the rota works on Thursday and Friday, and timesheet
   approval and the export work on Monday morning. (inferred from the README's
   description of the week and the no-merge rule in CONTRIBUTING.md)
4. Mobile app versions stay in use for months, so `/api/v1` responses only
   ever gain fields. (stated, CONTRIBUTING.md)
5. A team of four, one part-time, can change any feature without needing the
   person who wrote it. (inferred from team size)

## Principles
- All database access goes through `src/server/`; pages, components, actions
  and route handlers never import `db`.
  Source: stated, CONTRIBUTING.md. Held by all actions and pages; broken by 3
  of the 12 `/api/v1` route files.
- Every mutation checks venue membership with `requireMember`, at the lowest
  role allowed. Source: stated, CONTRIBUTING.md. Held by 19 of 30
  venue-scoped actions.
- Input is validated with a zod schema from `src/lib/validation/` before it
  reaches a service. Source: stated, CONTRIBUTING.md.
- Rules worth testing are pure functions with tests beside them; tests need no
  database. Source: stated, CONTRIBUTING.md; seen in all 16 test files.
- Money is integer cents; a shift is a venue-local date plus minutes; a
  timesheet is a pair of UTC timestamps. Source: stated, CONTRIBUTING.md.
- `src/lib/` does not import from `src/server/`. Source: stated; holds.

## Accepted trade-offs
- One deployable and one database for the web app and the mobile API.
  (inferred; nothing in the repo suggests a second team or service)
- The labour cost report uses day loadings only and leaves overtime and
  allowances to payroll. Source: comment in `src/server/reports/summary.ts`.

## Not worth reviewing
- Nothing excluded yet.

## Open questions
- Is a payroll export meant to be a fixed record of what was sent, or always a
  live calculation? (assumed: a fixed record is wanted)
- Should the mobile shift editor apply the same scheduling rules as the web
  editor? (assumed yes)
- Are migrations run by hand before a merge, or by something outside this
  repo? (assumed by hand)
- Is the event bus meant to grow more subscribers, or is it as large as it
  will get? (assumed no firm plan)
