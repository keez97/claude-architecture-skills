# Fieldwork architecture review

The overall shape is sound: the modular monolith, single database and outbox fit a three-person team at this volume, and I would not restructure any of it. What is worth fixing is seven specific issues, the first four of which break your own top two priorities (correct money, tenant isolation).

I could not run the test suite: dependencies aren't installed and the sandbox gave me nowhere writable to install them. Everything below comes from reading the code, except the totals comparison in item 3, which I ran directly.

## What to fix, in order

### 1. Cross-tenant leaks and an SQL injection
These are hours of work, and they are the only places I found that break "one business must never see another's data".

- **Search:** the exact-reference lookup at `app/search/service.py:167` has no `business_id` filter. Searching `INV-00042` returns every business's invoice with that number, and the title includes customer name and total.
- **Parts report:** the per-part query in `app/reports/queries.py:193` has no `business_id` filter, so it reports every tenant's SKUs, costs and prices.
- **Report sort:** `app/reports/router.py:47` puts the `sort` query parameter straight into `ORDER BY` (`queries.py:49`). Any user who can read reports can inject SQL.
- **Tests:** `tests/test_tenancy.py` covers customers, jobs and invoices only. Add a two-tenant test for search and for every report.

### 2. Payments and invoice balances can drift apart
A payment and its effect on the invoice are committed in two separate transactions, in every path (`app/payments/service.py:139-141`, `176-178`, `webhooks.py:75-77`). A failure between them leaves money recorded but the invoice still open.

- **Card charges:** `charge_invoice` calls the provider with no idempotency key and no pending row written first. On a timeout the user is told to "try again shortly"; if the first charge went through, the customer is charged twice and the first charge has no record here.
- **Refund webhook:** `_on_charge_refunded` adds the amount every time the event arrives, so a redelivered event double-counts the refund.
- **Concurrency:** `paid_cents` is updated read-modify-write with no row lock and no cap, so two payments at once can overpay or lose an update.
- **Fix:** write a pending payment first, send an idempotency key, apply payment and invoice change in one transaction with the invoice row locked, and record processed webhook event ids. Add a reconciliation query comparing `paid_cents` with the sum of payments.

### 3. Quotes and invoices compute totals with different algorithms
`app/jobs/pricing.py` discounts then taxes, rounding per line. `app/invoicing/totals.py` taxes then discounts the gross, rounding once.

- **VAT figure:** for £100 at 10% discount and 20% VAT, the quote shows £18.00 VAT and the invoice shows £20.00 VAT with a £12.00 discount. The total is the same; the VAT reported, and exported to Xero and QuickBooks, is not.
- **Pennies:** on 20,000 random multi-line cases the invoice total differed from the job total in 55%, by up to 5p. In 35% the invoice's own subtotal, tax and discount did not add up to its total.
- **Reports:** revenue reports sum job totals, not invoice totals, so they disagree with what was billed.
- **Fix:** pick one algorithm and use it in both places. This needs a decision on which is right; I believe the quote's.

### 4. Job status is written by four modules, and one has it wrong
ADR 0001 says only the owning module writes its records. Job status is set in `jobs`, `scheduling`, `invoicing` (which imports `Job` directly) and `payments/webhooks.py`.

- **The bug:** `app/scheduling/service.py:457` sets `"complete"`; everywhere else it is `"completed"`. Jobs finished by finishing the last appointment drop out of the unbilled-work report and all revenue reports.
- **Fix:** correct the string now and repair existing rows. Then move every transition into `jobs/service.py` behind named functions, so a typo like this cannot happen again.

### 5. The outbox is only half adopted
Only invoice emails and payment receipts go through it. The rest call the clients directly inside the request, before commit, against ADR 0002.

- **SMS:** booking, moving and cancelling an appointment each call `sms.send_sms` (`scheduling/service.py:291`, `352`, `403`). The call has no timeout, so a hung gateway blocks bookings and holds a database connection. If the commit then fails, the text has already gone.
- **Email:** `jobs/service.py:301` and `customers/service.py:50` do the same.
- **Failures are silent:** messages that exhaust retries are marked `failed` and nothing reads that status. This is the same "nobody knew until customers rang" failure the ADR was written to end.
- **Fix:** add outbox handlers for these messages, and alert on failed and old pending rows.

### 6. Accounting integrations before Sage arrives
Provider differences are `if provider == "xero" / elif "quickbooks"` branches in about a dozen places: `export.py`, `status_map.py`, `webhooks.py`, `invoicing/service.py:345` and `reports/queries.py:219`. Sage means editing all of them.

- **Fix:** one adapter per provider (contact, invoice, fetch, status, webhook parsing, link URL) and a registry. Do it as the first step of the Sage work, not before.
- **Token refresh:** `refresh_token` and `token_expires_at` are stored and never used; nothing refreshes an access token.
- **Wrong customer:** QuickBooks customers are matched by display name (`export.py:157`), so two customers with the same name share one QuickBooks record.
- **Duplicates and blocking:** exports run inside the web request, up to 100 invoices each with a 20-second timeout. The export is recorded in a separate commit from the invoice's `external_id`, so a crash between them re-exports the invoice.

### 7. Configuration fails open
- **Webhook secrets:** they default to `""` (`core/config.py:37-43`). If one is unset in production, signatures are computed with an empty key and anyone can forge a "payment succeeded" event. Refuse to start in production without them.
- **Bypassing settings:** `payments/provider.py`, `notifications/sms.py`, `attachments/storage.py` and the worker read `os.environ` directly. The worker's default database name (`fieldwork_dev`) differs from the app's.

## What to leave alone
- **Monolith, shared database, synchronous endpoints:** right for this team and volume.
- **`scheduling/rules.py`:** 1,300 lines, but pure functions with no I/O and their own tests.
- **Customers' repository/mapper layering:** inconsistent with every other module, but harmless. Don't spread it and don't spend time removing it.
- **Migrations:** they match the models.

## What I assumed
- **Production config:** PostgreSQL with all secrets set. I can't see it, so item 7 may be latent rather than live.
- **Paystream:** it accepts idempotency keys and redelivers webhooks, as most card providers do. I didn't check its documentation.
- **Pay page:** a separate front end serves `/pay/{invoice number}`; it isn't in this repo. Invoice numbers repeat across businesses, so check how that page identifies the business.
- **Appointments:** finishing the last appointment is the normal way a job gets finished, which is what makes item 4 urgent.
- **VAT:** UK treatment, where a discount reduces the taxable amount. Confirm with an accountant before changing invoice totals.
- **Ordering:** based on the README's stated priorities, not incident history, which I don't have.