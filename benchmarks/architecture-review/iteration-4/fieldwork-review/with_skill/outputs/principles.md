# Architecture principles: Fieldwork

Maintained by architecture-review. Edit freely; later reviews read this first.

Written 2026-12-25 with nobody available to confirm. Entries are labelled
stated (from the README, CLAUDE.md or an ADR), inferred (from code or history)
or assumed. Nothing here is confirmed yet.

## Context
Job management for small trade businesses: quotes, scheduling, parts, invoices,
card payments, export to accounting packages. About 200 businesses and 3,000
jobs a week (README). Three engineers who also run production. One web
container, one worker container, one PostgreSQL database, attachments on a
mounted volume.

## Drivers (most important first)
1. Invoices and payments must be correct. (stated, README "What matters most")
2. One business must never see another's data. (stated, README; ADR 0003)
3. Adding an accounting integration should be routine work; Sage is next, then
   FreeAgent. (stated, README)
4. Three people must be able to run it: few moving parts, nothing lost
   silently. (inferred from ADR 0001 and ADR 0002, which both give operating
   cost and the two Celery outages as their reasons)

## Principles
- One deployable, one database; modules are directories under `app/`.
  Source: stated, ADR 0001.
- A module is called only through its `service.py`; all writes to a module's
  tables, and to fields on its records, go through that service.
  Source: stated, ADR 0001. Seen: only 2 files import another module's models
  (`app/invoicing/service.py`, `app/payments/webhooks.py`), but job status is
  also written from scheduling, invoicing and payments.
- Reporting may read any table with read-only SQL in `app/reports/queries.py`.
  Source: stated, ADR 0001.
- Email and SMS go through the outbox in the same transaction as the change;
  request code does not call the email or SMS clients.
  Source: stated, ADR 0002. Seen: 2 of 7 message kinds do; the other 5 are
  sent directly from `jobs`, `customers` and `scheduling` services.
- Every table has `business_id`, every query filters on it, and it comes from
  the signed-in user, never from the request. Lookups before the business is
  known (sign-in, token, webhook by provider id) are the only exceptions.
  Source: stated, ADR 0003.
- Settings are read from `app.core.config.settings`.
  Source: stated, CLAUDE.md. Seen: 4 files read `os.environ` directly.
- Money is integer pence, rates are basis points, rounding goes through
  `app/core/money.py`. Source: stated, CLAUDE.md.
- Service functions commit; helpers documented "the caller commits" only flush.
  Source: stated, CLAUDE.md.
- Routers hold no logic. Source: stated, CLAUDE.md; holds in the routers read.

## Accepted trade-offs
- One shared database for all modules and all tenants. Source: ADR 0001,
  ADR 0003.
- Outbox delivery is at-least-once and a few seconds late; one polling worker.
  Revisit if high-throughput background work is needed. Source: ADR 0002.
- Module boundaries are a convention held by review, not by the runtime.
  Source: ADR 0001.
- No cache; synchronous endpoints answered straight from PostgreSQL.
  Source: README.
- Search index is rebuilt every 15 minutes, so results can be that stale.
  Source: README "Scheduled work".

## Not worth reviewing
- `app/scheduling/rules.py`: 1,291 lines, pure functions with no imports from
  the rest of the app, its own test file, no commits in the last 12 months.
  (inferred)

## Open questions
- Which calculation is right for a discounted invoice: discount before VAT,
  line by line (`app/jobs/pricing.py`), or VAT first and discount off the
  gross (`app/invoicing/totals.py`)? (assumed: discount before VAT, and quote,
  job and invoice must show the same figures)
- Is moving the remaining email and SMS sends onto the outbox still intended,
  or were the direct calls left on purpose? (assumed: still intended; ADR 0002
  makes no exception)
- Does anything outside this repo refresh Xero and QuickBooks access tokens?
  `refresh_token` is stored and never read. (assumed: no)
- Is the customers repository/factory/mapper layering the target for other
  modules, or a one-off? (assumed: one-off; no other module adopted it)
- How do migrations run in production, given the image does not contain
  `migrations/` or `alembic.ini`? (assumed: from a checkout, outside the image)
