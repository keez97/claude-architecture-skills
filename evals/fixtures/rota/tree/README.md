# Rota

Staff scheduling for cafés, bars and restaurants. Managers build the week's
rota, publish it, and approve timesheets at the end of the pay period. Staff
see their shifts, set their availability, swap shifts with each other and
clock in and out.

This repository is the web application and the REST API used by the mobile
app. The mobile app itself (React Native) lives in its own repository.

## Who uses it

About 350 venues and 6,000 staff accounts, almost all in Australia and New
Zealand. Most venues have between 8 and 30 staff; a handful of groups run
five or more venues under one owner.

The week has a shape. Thursday and Friday are the busy days: that is when
managers build and publish the rota for the following week, and when most of
the editing, publishing and notification traffic happens. Monday morning is
the second peak, when timesheets for the previous week are approved and the
payroll export is sent to the venue's accountant.

Two things matter more than anything else:

- Staff must never see another venue's rota or pay rates. People often work
  at more than one venue, sometimes for competing owners.
- The payroll export goes straight to the venue's accountant and is what
  people are paid from. The numbers in it have to be right.

## The team

Four developers. Priya and Dan work across the whole application. Sofia is
mostly on the interface: the rota editor, forms and the component library.
Kwame is a part-time contractor (two days a week) who owns the mobile app
and looks after the `/api/v1` handlers it calls.

## Stack

- Next.js (App Router) with server components and server actions, TypeScript
- PostgreSQL through Drizzle ORM (`drizzle-orm` with the `postgres` driver)
- zod for input validation
- vitest for tests
- Tailwind for styling
- Mailbarrow for transactional email, called over HTTP
- Deployed on Vercel (Sydney region), with two cron routes declared in
  `vercel.json`

## Layout

```
src/
  app/                 routes: pages, layouts, route handlers
    (auth)/            sign-in and accepting an invitation
    (app)/             the signed-in application, one section per venue
    api/v1/            REST handlers for the mobile app
    api/cron/          routes called by Vercel cron
  actions/             server actions, one file per feature
  components/          React components, grouped by feature; ui/ is shared
  server/              services and queries, grouped by feature
    events/            the application event bus
  db/                  Drizzle schema, client and SQL migrations
  lib/                 shared code: session helpers, award rules, time and
                       money helpers, validation schemas, the mail client
scripts/               migrate and seed
```

## How a request flows

A page is a server component. Its layout or the page itself calls
`requireMember(venueId, role)` from `src/lib/auth`, which reads the session
cookie, loads the caller's membership of the venue and stops the request if
there is none. The page then reads through functions in `src/server/` and
renders.

Changes are made by server actions in `src/actions/`. An action validates its
input with a zod schema from `src/lib/validation/`, calls a service function,
and revalidates the affected paths. The rota editor keeps no client-side
store: the week and filters are URL parameters, and edits show immediately
through React's optimistic updates while the action runs.

The mobile app signs in through `/api/v1/auth/login`, which issues a bearer
token, and then calls the handlers under `/api/v1`.

## Time and money

Each venue has an IANA time zone. A shift is stored as the venue-local date
with start and end as minutes from midnight (an end past 1440 runs into the
next day). Timesheets record clock-in and clock-out as UTC timestamps.
`src/lib/time.ts` has the helpers for moving between the two.

Money is integer cents throughout. Pay is worked out by the award rules in
`src/lib/awards.ts`: ordinary hours, penalty rates by day and time of day,
casual loading and overtime.

## Notifications

Publishing a rota and approving timesheets raise events on the bus in
`src/server/events/`. The subscribers in `src/server/notifications/` create
the in-app notifications and send the emails. Shift reminders are sent by the
hourly `/api/cron/reminders` route; `/api/cron/expire-swaps` closes swap
requests whose shift has passed.

## Running it locally

You need Node 20 or later and PostgreSQL 15 or later.

```bash
cp .env.example .env.local
npm install
npm run db:migrate
npm run db:seed        # two venues, eight staff, a published week
npm run dev
```

The seed prints the sign-in details for a manager and a staff member.

Without `MAILBARROW_API_KEY` the mail client logs messages instead of
sending them.

## Checks

```bash
npm run typecheck
npm test
npm run lint
```

Tests cover the logic that does not need a database: the award rules, the
scheduling rules, time and money helpers, validation schemas and the event
bus. See `CONTRIBUTING.md` for conventions.
