# Architecture principles: Fieldwork

Maintained by architecture-review. Edit freely; later reviews read this first.

## Context
Job management for small trade businesses: quotes, scheduling, parts, invoices,
card payments, accounting export. About 200 businesses and 3,000 jobs a week.
Three engineers build and run it. One web container, one worker container, one
PostgreSQL database, attachments on a mounted volume.

## Drivers (most important first)
1. Invoices and payments must be correct. (stated, README "What matters most";
   assumed still current, 2026-12-25)
2. One business must never see another's data. (stated, README and ADR 0003;
   assumed still current, 2026-12-25)
3. Adding an accounting integration should be routine work; Sage is next, then
   FreeAgent. (stated, README; assumed still current, 2026-12-25)

## Principles
- Modules call each other only through the other module's `service.py`, and
  only the owning module writes its tables or changes fields on its records.
  Exceptions: `app/core`, `app/auth/dependencies.py`, read-only SQL in
  `app/reports/queries.py`. Source: stated, ADR 0001 and CLAUDE.md.
- Email and SMS go through the outbox in the same transaction as the change;
  request code does not call the email or SMS clients. Source: stated, ADR 0002.
  Inferred 2026-12-25: 2 call sites follow this, 5 do not.
- Every table has `business_id`; every query filters on it; the id comes from
  the signed-in user, never the request. The only unfiltered lookups are
  sign-in by email, bearer-token resolution and webhook matching by provider
  id. Source: stated, ADR 0003.
- Settings are read from `app.core.config.settings`. Source: stated, CLAUDE.md.
  Inferred 2026-12-25: 4 files read `os.environ` directly.
- Money is integer pence, rates are basis points, rounding goes through
  `app/core/money.py`. Source: stated, CLAUDE.md.
- Service functions commit; helpers documented as "the caller commits" only
  flush. Source: stated, CLAUDE.md.
- Routers hold no logic. Source: stated, CLAUDE.md; seen in 14 of 15 routers
  (`app/reports/router.py` builds SQL ordering and calls queries directly).
- Standard module shape is models / schemas / service / router. Source: stated,
  README; seen in 15 of 16 modules (`app/customers` adds a repository layer).

## Accepted trade-offs
- One deployable and one shared database for all modules and tenants.
  Source: ADR 0001, ADR 0003.
- A polling database outbox instead of a broker; at-least-once delivery a few
  seconds behind the request. Revisit only for high-throughput background
  work. Source: ADR 0002.
- Reports read across module tables with raw read-only SQL. Source: ADR 0001.
- Synchronous endpoints, no cache. Source: README.

## Not worth reviewing
- Nothing excluded yet.

## Open questions
- Is the repository / domain / mapper layering in `app/customers` the intended
  direction for other modules, or a one-off? (assumed one-off: introduced
  2025-07, not adopted by any other module since)
- When a discount applies, which totals calculation is correct: discount before
  tax (`app/jobs/pricing.py`) or tax before discount (`app/invoicing/totals.py`)?
  (assumed discount before tax; needs confirming with whoever owns VAT rules)
- Does the payment provider accept idempotency keys and send unique event and
  refund ids on webhooks? (assumed yes)
- Where do CI, the release step that runs migrations, and the cron jobs live?
  Nothing in this repo defines them. (assumed outside the repo)
