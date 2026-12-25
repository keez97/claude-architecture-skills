# Architecture principles: Fieldwork

Maintained by architecture-review. Edit freely; later reviews read this first.

## Context
Job management for small trade businesses: quotes, scheduling, parts, invoices,
card payments, export to accounting packages. About 200 businesses and 3,000
jobs a week (README). Three engineers, who are also on call. One web container,
one outbox worker and one PostgreSQL database; attachments on a volume.

## Drivers (most important first)
1. Invoices and payments must be correct. (stated: README "What matters most")
2. One business must never see another's data. (stated: README, ADR 0003)
3. Adding an accounting integration should be routine; Sage is next, then
   FreeAgent. (stated: README)

## Principles
- A module is called only through its `service.py`; no module imports another's
  models or writes its tables. Exceptions: `app/core`,
  `app/auth/dependencies.py`, read-only SQL in `app/reports/queries.py`.
  Source: stated, ADR 0001 and CLAUDE.md; holds in 45 of 50 cross-module
  imports (2026-12-25).
- Email and SMS go through the outbox, enqueued in the same transaction as the
  change; request code does not call the clients.
  Source: stated, ADR 0002; holds at 2 of 7 send sites (2026-12-25).
- Every table has `business_id`; every query filters on it; service functions
  take it as their second argument. Only sign-in, token resolution and webhook
  matching may look up without it.
  Source: stated, ADR 0003; 2 queries break it (2026-12-25).
- Service functions commit; helpers documented "the caller commits" only flush.
  Source: stated, CLAUDE.md.
- Settings come from `app.core.config.settings`.
  Source: stated, README; 4 files read `os.environ` instead (2026-12-25).
- Money is integer pence and basis points, rounded only by `app/core/money.py`.
  Source: stated, CLAUDE.md; seen throughout.
- Modules have the same four files (models, schemas, service, router).
  Source: stated, README; inferred that `app/customers`' extra repository
  layer is not the target, since no other module adopted it.

## Accepted trade-offs
- One shared database, module boundaries held by review. (ADR 0001)
- A polling outbox with one worker, at-least-once delivery. (ADR 0002)
- Tenancy by column in shared tables, not per-tenant databases. (ADR 0003)
- Synchronous endpoints, no cache. (README)

## Not worth reviewing
- `app/scheduling/rules.py`: large, but pure, tested and unchanged for a year.

## Open questions
- Is the outbox still the target for every email and SMS? (assumed yes)
- Should an invoice total by the same rule as the quote and job it came from,
  and which rule is right: discount before tax, or after? (assumed they must
  match; the rule itself is undecided)
- Is `app/customers`' repository/factory layer meant to spread or to go?
  (assumed to go)
- Does Paystream support idempotency keys and redeliver webhooks? (unknown)
- Does anything outside the repo watch the outbox table or the worker?
  (assumed no)
