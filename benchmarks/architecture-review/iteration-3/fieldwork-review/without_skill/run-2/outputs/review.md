**Scope:** I read the whole repository (app, worker, scripts, tests, migrations, ADRs). I could not run the test suite: dependencies aren't installed and the sandbox is read-only. Everything below comes from reading the code, plus one pure-Python comparison of the two pricing modules that I did run.

The overall architecture is sound for three people and 200 tenants, and I would not change it. What is worth fixing is where the code has drifted from its own ADRs, and the drift lands on your top two priorities: money and tenant isolation.

## What to fix, in order

### 1. Cross-tenant data leaks (do this week; each fix is hours)
Registration is public, so anyone can get an owner account and reach all three.
- **Search:** the exact-reference lookup at `app/search/service.py:167` has no `business_id` filter. Searching `INV-00042` returns every business's invoice 42, with customer name and total in the title.
- **Parts report:** the per-part query at `app/reports/queries.py:193` has no `business_id` filter, so it shows SKUs, costs and prices across all businesses.
- **SQL injection:** `sort` from the query string is interpolated into `ORDER BY` (`app/reports/router.py:47` → `app/reports/queries.py:49`). Whitelist the column names.
- **Guard:** `tests/test_tenancy.py` covers only customers, jobs and invoices. Add one test that seeds tenant A and calls every GET endpoint as tenant B. Review alone has now missed this three times; Postgres row-level security is worth considering later as a backstop.

### 2. Two one-line bugs to ship alongside
- **Job status typo:** `app/scheduling/service.py:457` sets `job.status = "complete"`; everywhere else it is `"completed"`. Jobs finished through a visit drop out of the unbilled-work and revenue reports. This needs a data backfill too.
- **SMS timeout:** `app/notifications/sms.py:52` has no timeout and is called inside web requests, so a hung gateway hangs bookings.

### 3. Payment paths are not atomic or idempotent (roughly 1–2 weeks)
- **Split commits:** a payment is committed, then the invoice is updated in a second transaction (`app/payments/service.py:139-141`, `app/payments/webhooks.py:75-79`). If the second step fails, the money is taken and the invoice is never credited; the webhook retry then answers `already_recorded`.
- **Refund replays:** `charge.refunded` has no event de-duplication (`webhooks.py:95-115`), so a retried webhook subtracts the refund twice.
- **Double charges:** `create_charge` sends no idempotency key and writes no local record before calling the provider. A timeout followed by "try again" can charge the card twice.
- **Concurrent payments:** nothing locks the invoice, so two payments at once can both pass the balance check.
- **Fix:** the root cause is the "service functions commit" convention. On money paths, use the "caller commits" variants the codebase already has elsewhere, lock the invoice row, commit once, and store provider event ids.
- **Webhook secrets:** they default to `""` (`app/core/config.py:37`). Fail startup in production if any is unset; otherwise webhook signatures can be forged.

### 4. Quotes/jobs and invoices are priced by two different algorithms (needs a decision, then days)
- **The difference:** `app/jobs/pricing.py` discounts then taxes, rounding per line. `app/invoicing/totals.py` taxes then discounts, rounding once.
- **Totals drift:** on 20,000 random baskets the totals differed in 56% of cases, by up to 5p. Real prices are rounder, so expect it less often in production.
- **VAT differs on every discounted invoice:** £100 at 10% off shows £18.00 VAT on the quote and £20.00 on the invoice. The £20.00 figure is what gets exported to Xero and QuickBooks.
- **Decision for you:** I believe VAT is due on the discounted price, which would make the invoice side wrong; confirm with an accountant. Then keep one implementation.
- **Knock-on:** reports total from jobs, so they disagree with invoices too.

### 5. Finish ADR 0002 (a few days)
- **Direct sends:** five call sites still send email or SMS inside the request, before commit: `app/customers/service.py:50`, `app/jobs/service.py:301`, `app/scheduling/service.py:291`, `:352`, `:403`. A gateway error turns a booking into a 500, and a failed commit leaves a customer texted about a booking that doesn't exist.
- **Silent drops:** the outbox marks a message failed after six attempts, about 16 minutes, and nothing alerts. A mail-relay outage longer than that loses invoice emails, which is the outage the ADR was written to prevent.

### 6. Accounting provider seam (do it as the first step of Sage, not before)
- **Scattered branching:** `if provider == "xero" / elif "quickbooks"` appears in about 13 places across `integrations/export.py`, `status_map.py`, `webhooks.py`, `invoicing/service.py:345` and `reports/queries.py:219`. One adapter class per provider behind a registry makes Sage a single new file.
- **Fix while there:**
  - No code refreshes OAuth tokens.
  - Export commits, then marks the invoice exported in a second transaction, so a crash in between duplicates the invoice remotely.
  - QuickBooks matches customers by display name, so two "John Smith"s merge.
  - Bulk export makes up to 100 invoices' worth of HTTP calls inside one web request.

### 7. Cheap guard rails (ongoing)
- **Job status ownership:** it is written from four modules: jobs, scheduling, invoicing and payments, the last two by importing `app.jobs.models` against ADR 0001. That is how the typo in item 2 happened, and why a manual refund leaves a job "paid" while the webhook refund does not. Move transitions into `jobs/service.py`.
- **Enforcement:** add import-linter for the module rule and run tests on Postgres in CI. The suite is SQLite-only, so locking and `SKIP LOCKED` are never exercised.

## Leave alone
- The modular monolith, shared database, polling outbox and sync endpoints.
- `scheduling/rules.py`: it is large but pure and well tested.
- The customers repository/factory/mapper layering: over-built for one backend, but harmless.
- The 15-minute search reindex and attachments on a local volume: fine until you need a second web container.

## Assumptions
- Production sets all secrets and `ENVIRONMENT=production`; I can't see deploy config.
- OAuth connect and token refresh for Xero/QuickBooks happen outside this repo. If they don't, exports fail once the access token expires, and that moves up to item 3.
- Paystream retries webhooks on non-2xx responses, as most providers do.
- No CI config is in the repo, so I assumed tests run locally or in a system I can't see.
- Effort figures are my rough estimates for your team of three.