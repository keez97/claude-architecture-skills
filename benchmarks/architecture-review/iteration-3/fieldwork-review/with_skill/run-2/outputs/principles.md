# Architecture principles: Fieldwork

Maintained by architecture-review. Edit freely; later reviews read this first.

## Context
Job management for small trade businesses: quotes, scheduling, parts, invoices,
card payments, accounting export. About 200 businesses and 3,000 jobs a week
(README). Three engineers who also run production. One web container, one
worker container, one PostgreSQL database, attachments on a mounted volume.

## Drivers (most important first)
1. Invoices and payments must be correct. (stated, README "What matters most")
2. One business must never see another's data. (stated, README, ADR 0003)
3. Adding an accounting integration should be routine; Sage is next, then
   FreeAgent. (stated, README)
4. Three people must be able to operate it: few moving parts. (stated,
   ADR 0001 and ADR 0002)

## Principles
- One deployable, one database; modules are directories under `app/`.
  Source: ADR 0001.
- A module is called only through its `service.py`; no module writes another
  module's tables or changes fields on its records. Source: ADR 0001, CLAUDE.md.
  Seen: 2 files import another module's models (`app/invoicing/service.py`,
  `app/payments/webhooks.py`); `app/scheduling/service.py` sets job fields.
- Reporting may read any table with read-only SQL in `app/reports/queries.py`.
  Source: ADR 0001.
- Email and SMS go through the outbox, enqueued in the same transaction as the
  change; request code does not call the clients. Source: ADR 0002, CLAUDE.md.
  Seen: 2 of 7 send sites do this (assumed still the goal, see open questions).
- Every table has `business_id`; every query filters on it; services take it as
  their second argument; it comes from the signed-in user only. The exceptions
  are sign-in, token lookup and webhook matching. Source: ADR 0003.
- Settings come from `app.core.config.settings`. Source: CLAUDE.md.
  Seen: 4 files read `os.environ` directly.
- Money is integer pence, rates are basis points, rounding is half-up through
  `app/core/money.py`. Source: CLAUDE.md.
- Service functions commit; helpers documented "the caller commits" only flush.
  Source: CLAUDE.md.

## Accepted trade-offs
- Single shared database for all modules and tenants. Source: ADR 0001, 0003.
- Polling outbox, at-least-once delivery, a few seconds late. Revisit if
  high-throughput background work is needed. Source: ADR 0002.
- Synchronous endpoints, no cache. Source: README.
- Module boundaries are held by review, not by tooling. Source: ADR 0001.

## Not worth reviewing
- `app/scheduling/rules.py`: large, pure, tested, no commits in 12 months.

## Open questions
- Is the outbox still the target for all email and SMS? (assumed yes: ADR 0002
  postdates the commit that made services send directly)
- Should invoices follow the job's pricing rule (discount before tax, rounded
  per line) or the other way round? (assumed the job's rule)
- Is the customers repository/factory layering meant to spread to other
  modules? (assumed no: it has not been copied since July 2025)
- Does the payment provider accept idempotency keys and redeliver webhooks?
  (assumed yes to both)
- Does anything outside this repo refresh accounting access tokens?
  (assumed no)
