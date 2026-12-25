# Architecture review: Fieldwork

The architecture is sound for a three-person team, and I would not restructure it. What is worth fixing is that the three rules the ADRs set are each broken in a few places, and those breaks cause real bugs in exactly the areas the README says matter most.

I read all of the app, worker, scripts and migrations, and skimmed the tests. I could not run the test suite: dependencies are not installed and the sandbox blocked installing them. The pricing figures below come from running the two pricing modules directly; everything else is from reading the code.

## Fix in this order

### 1. Cross-tenant leaks (hours each, do first)
- **SQL injection in a report:** the `sort` query parameter is pasted into `ORDER BY` at `app/reports/router.py:47` and `app/reports/queries.py:49`. Registration is open, so anyone can create an owner account and use a subquery there to read other businesses' data.
- **Search leaks by reference:** the exact-reference lookup at `app/search/service.py:167` has no `business_id` filter. Searching `J-000123` returns every business's job with that reference, and invoice hits include the customer name and total.
- **Parts report leaks:** the per-part query at `app/reports/queries.py:203` has no `business_id` filter, so it returns every tenant's SKUs, costs and prices.
- **Tests miss all three:** `tests/test_tenancy.py` covers only customers, jobs and invoices. Add a two-tenant test for every list, search and report endpoint.

### 2. Payments can double-charge and drift from invoices
- **Two transactions:** the payment is committed, then the invoice is updated in a second transaction (`app/payments/service.py:139-141`, also the manual, refund and webhook paths). A failure between them leaves a succeeded payment on an unpaid invoice.
- **Retry double-charges:** `create_charge` sends no idempotency key. On a timeout the user is told to try again, and nothing records the first attempt.
- **No invoice lock:** two concurrent charges both pass the balance check.
- **Refunds double-count:** `_on_charge_refunded` (`app/payments/webhooks.py:95`) adds the refund amount every time the event arrives, and there is no event-id dedup. A provider redelivery is enough.
- **Webhook secrets default to empty:** `app/core/config.py:39` and the two accounting keys default to `""`. A deploy missing the variable accepts forged events. Fail at startup instead.

### 3. Invoice VAT is wrong when there is a discount
- **Two pricing engines:** `app/jobs/pricing.py` discounts then taxes, rounding per line. `app/invoicing/totals.py` taxes the full amount, discounts the gross and rounds once.
- **VAT overstated:** for £100 at 10% off and 20% VAT, the job shows VAT £18.00 and the invoice shows £20.00, both totalling £108.00. The Xero and QuickBooks exports carry the overstated figure.
- **Totals disagree:** on 20,000 random cases, the job total and invoice total differed in about half (up to 4p). In about a third, the invoice's printed rows did not add up to its total.
- **Fix:** use one engine for both. Confirm the VAT treatment with an accountant before changing issued figures.

### 4. Job status is written by four modules, and one gets it wrong
- **The bug:** `app/scheduling/service.py:457` sets `job.status = "complete"`; everywhere else it is `"completed"`. Jobs finished through an appointment drop out of the unbilled-work and revenue reports, so finished work goes unflagged for invoicing. The test only checks `completed_at`.
- **The cause:** scheduling, invoicing (`app/invoicing/service.py:19`) and the payments webhook (`app/payments/webhooks.py:20`) all mutate jobs directly, against ADR 0001.
- **Fix:** move the transitions into `jobs/service.py`, then backfill existing `'complete'` rows.

### 5. The outbox is only half adopted
- **Direct sends in requests:** only invoice emails and receipts go through the outbox. Job-completed and welcome emails and all scheduling texts are sent inside the request before commit (`app/jobs/service.py:301`, `app/customers/service.py:50`, `app/scheduling/service.py:291`). A relay outage blocks completing jobs and booking visits, and a failed commit still sends the message.
- **No SMS timeout:** `send_sms` can hang with a database transaction open.
- **Worker gaps:** it holds row locks across HTTP calls, and nothing alerts on messages that reach `failed`.

### 6. Accounting integrations, before Sage starts
- **Provider branching is scattered:** `if provider == "xero" / elif "quickbooks"` appears across `export.py`, `status_map.py`, `webhooks.py`, `reports/queries.py:219` and `invoicing/service.py:345`. Put it behind one provider interface so Sage is one new file.
- **No token refresh:** `refresh_token` and `token_expires_at` are stored but never used. Tokens are also stored in plain text.
- **Exports can duplicate:** the remote create and the local record are not atomic, so a retry after a crash creates a second invoice.

### 7. Guardrails so these do not come back
- **No CI:** nothing in the repo runs tests or lint on a commit.
- **Boundaries are review-only:** an import-linter rule would have caught item 4.
- **Tests run only on SQLite:** `FOR UPDATE`, `SKIP LOCKED` and all the concurrency issues above are never exercised. Run the payment and outbox tests against Postgres.

### 8. Lower priority
- **Config read outside `settings`:** SMS, payments, attachments and the worker read `os.environ` directly. The worker ignores `.env` and defaults to a different database name (`fieldwork_dev`).
- **Double-booking race:** `assign` has no lock or constraint, so two concurrent bookings for the same crew member can overlap.
- **Float quantities:** line quantities are stored as `Float`, next to integer-pence money.
- **Customers module:** it has a repository, factory, domain and mapper layer that no other module has, about 600 lines for one SQL backend. Flatten it when you are next in there.

## Leave alone
- **Core decisions:** the modular monolith, the single database, the outbox design, synchronous endpoints and `business_id` tenancy all fit the team and the volume.
- **Search reindex:** the 15-minute full rebuild is wasteful but fine at 200 businesses.
- **Attachments:** the local volume is fine while there is one web container.

## Assumptions
- The README's priorities (money, tenant isolation, integrations) are still yours; the order above follows them.
- Production runs Postgres with real environment variables, as in the compose file, so the `.env` drift mostly bites locally.
- The `/pay/{invoice.number}` page lives in a frontend outside this repo. Invoice numbers repeat across businesses, so check how that page picks the tenant.
- The payment provider redelivers webhooks and supports idempotency keys, as most do.
- Nothing outside this repo refreshes accounting tokens.