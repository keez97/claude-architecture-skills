# Architecture principles: Fieldwork

Maintained by architecture-review. Edit freely; later reviews read this first.

## Context
Job management for small trade businesses: quotes, scheduling, parts, invoices,
card payments, accounting export. About 200 businesses and 3,000 jobs a week
(README). Three engineers who also run production: one web container, one
worker container, one PostgreSQL database, attachments on a mounted volume.

## Drivers (most important first)
1. Invoices and payments must be correct. (stated, README "What matters most")
2. One business must never see another's data. (stated, README; ADR 0003)
3. Adding an accounting integration should be routine; Sage is next, then
   FreeAgent. (stated, README)
4. Small enough for three people to operate: one deployable, one database, no
   broker. (stated, ADR 0001 and ADR 0002)

## Principles
- Modules call each other only through `service.py`; no module writes another
  module's tables or changes fields on its records. Reporting may read any
  table with read-only SQL. Source: ADR 0001. Seen: broken by
  `invoicing`, `payments/webhooks.py` and `scheduling`, which all set
  `job.status` (review of 2026-12-25).
- Email and SMS go through the outbox in the same transaction as the change;
  request code does not call the clients. Source: ADR 0002. Seen: 2 message
  kinds use the outbox, 5 call sites still send directly.
- Every table has `business_id` and every query filters on it, except lookups
  made before the business is known (sign-in, token, webhook). Source: ADR 0003.
- Settings come from `app.core.config.settings`. Source: CLAUDE.md. Seen: four
  files read `os.environ` instead.
- Money is integer pence, rates are basis points, rounding is half-up through
  `app/core/money.py`. Source: CLAUDE.md; seen throughout.
- Service functions commit; helpers documented "the caller commits" only
  flush. Source: CLAUDE.md.
- Routers hold no logic. Source: CLAUDE.md; seen in all 15 routers.

## Accepted trade-offs
- One shared database for all modules and all tenants. Source: ADR 0001, 0003.
- Outbox delivery is at-least-once and a few seconds late; one polling worker.
  Revisit if high-throughput background work is needed. Source: ADR 0002.
- Module boundaries are held by review, not by the runtime. Source: ADR 0001.
- Synchronous endpoints, no cache. Source: README.

## Not worth reviewing
- `app/scheduling/rules.py`: large, pure, tested, unchanged for 12 months.

## Open questions
- Is the repository/domain/mapper layering in `app/customers` the intended
  direction for other modules? (assumed no: 1 of 16 modules, not in any ADR)
- Which pricing rule is right for invoices: line by line with tax after
  discount (`jobs/pricing.py`) or whole-invoice with discount after tax
  (`invoicing/totals.py`)? (assumed the first, pending the accountant's view)
- How is production configured and deployed? Nothing in the repo shows it.
  (assumed it mirrors `docker-compose.yml`)
- Does Paystream support idempotency keys and redeliver webhooks? (assumed
  webhooks can arrive more than once)
