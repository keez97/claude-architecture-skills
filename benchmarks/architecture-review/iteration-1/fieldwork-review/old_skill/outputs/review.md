## Verdict

The architecture is sound for a three-person team at this scale, and I would not restructure it. What needs fixing is that the three written rules (tenancy, outbox, module boundaries) are held only by review, and each has been broken in ways that hit your top two priorities. Three of the breaks are live data-exposure bugs that should be fixed this week.

This was a read-only review. I could not run the test suite (dependencies aren't installed and the sandbox filesystem is read-only), so findings come from reading the code. The one exception is the totals mismatch in item 3, which I confirmed by running the two pricing functions side by side.

## What to fix, in order

1. **Tenant leaks and one status bug (hours each, do first).**
   - **Search:** the exact-reference lookup at `app/search/service.py:167` has no `business_id` filter. Any signed-in user who searches `INV-00042` gets every business's match, with customer name and invoice total in the title.
   - **Parts report:** the per-part query in `parts_usage` (`app/reports/queries.py:193`) has no `business_id` filter, so it returns SKUs, costs and prices across all businesses.
   - **SQL injection:** the `sort` parameter in `app/reports/router.py:47` is interpolated straight into `ORDER BY` at `app/reports/queries.py:49`. Registration is open, so anyone can get an owner account and reach it.
   - **Job status typo:** `app/scheduling/service.py:457` sets `"complete"` where everything else uses `"completed"`. Jobs finished by finishing the last visit drop out of the unbilled-work and revenue reports and cannot be reopened. Existing rows need a data fix too.

2. **Payments are neither atomic nor idempotent.**
   - **Two transactions:** the payment is committed, then the invoice is updated in a second commit (`app/payments/service.py:139-141`, and the same in the webhook). A failure between them leaves a succeeded payment on an unpaid invoice, and the webhook retry answers "already_recorded", so it never heals.
   - **Reachable today:** void an invoice while a payment link is outstanding, then the customer pays; the payment is committed before the void check raises.
   - **No row locks:** `paid_cents += amount` is unlocked, so two concurrent payments can lose one or overpay.
   - **Double charge:** the card is charged before anything is written locally, with no idempotency key, and a timeout tells the user to try again.
   - **Refund replays:** `_on_charge_refunded` adds the refund amount on every delivery, so a redelivered webhook double-counts it.
   - **Fix:** lock the invoice row, write the payment, invoice change and outbox row in one transaction, store processed webhook event ids, and write a pending payment before calling the provider.

3. **Quotes and invoices are totalled by two different algorithms.** `app/jobs/pricing.py` discounts each line and then taxes it; `app/invoicing/totals.py` taxes first and discounts the gross.
   - **VAT overstated:** for £100 with a 10% discount, the quote shows £18.00 VAT and the invoice shows £20.00, on the same £108 total. That figure is what goes to Xero and QuickBooks.
   - **Penny differences:** totals differ by 1p on ordinary inputs, for example a quote at £151.96 invoiced at £151.95.
   - **Fix:** one pricing function used by quotes, jobs and invoices, and change `quantity` from `Float` to a decimal column. Which rule is correct needs your accountant; I believe it is the quote one.

4. **Most messages bypass the outbox.** Only invoice emails and receipts use it.
   - **In-request sends:** booking, reschedule and cancel texts (`app/scheduling/service.py:291,352,403`) and the job-completed and welcome emails are sent inside the request, before commit.
   - **No timeout:** `send_sms` has none, so a slow gateway holds a request and its transaction open, and a gateway error rolls back the booking after the crew text has already gone.
   - **Worker batches:** the worker commits once per batch (`worker/outbox_worker.py:41-53`), so a crash resends up to 20 messages.
   - **Silent failures:** nothing alerts when messages reach `failed`, which is the outage ADR 0002 was written to prevent.

5. **Tests cannot see any of the above.** They run on SQLite, so locking and `SKIP LOCKED` are never exercised, migrations are never run, and the tenancy test covers three getters. Run the suite against Postgres, add a two-business sweep over every list, search and report endpoint, and run `alembic check`. Do this alongside item 2.

6. **Job status is written by four modules.** Jobs, scheduling, invoicing and the payments webhook all set `job.status` directly, and invoicing and payments import `app.jobs.models`. The typo in item 1 is the result. Give `jobs/service.py` the transition functions and have the others call them.

7. **Accounting providers are `if/elif` branches in six files across three modules.** That includes invoice URLs in `app/invoicing/service.py:345-350` and status lists in `app/reports/queries.py:219-226`.
   - **Adapter:** put one adapter per provider behind a registry as the first step of the Sage work, not before it.
   - **Tokens:** `refresh_token` is stored but nothing ever uses it.
   - **Duplicate exports:** an export that fails between its two commits will be pushed again by the next batch.

8. **Settings drift (small).** The SMS client, payment client, attachment storage and worker read `os.environ` directly, and the worker's default database name differs from the app's. Webhook secrets default to an empty string (`app/core/config.py:37`) with no startup check, so an unset secret means forgeable webhooks.

## What I would leave alone

- **The big decisions:** the modular monolith, single database, synchronous endpoints and outbox-over-Celery all fit your size.
- **`app/customers`:** its repository, factory and mapper layers are more indirection than the other modules have, but harmless. Don't copy the pattern, and don't spend time removing it.
- **`app/scheduling/rules.py`:** it is 1,291 lines, but pure and well tested.
- **Low-volume risks:** the full search reindex every 15 minutes, the local attachment volume, and the unlocked stock and double-booking races are acceptable at 3,000 jobs a week.

## Assumptions

- The README is accurate about scale, deployment and priorities; I ranked against those.
- UK VAT is due on the discounted price, so the quote calculation is the correct one.
- Paystream redelivers webhooks and accepts idempotency keys, as most card providers do.
- Production has the webhook secrets and API keys set.
- There is no CI in the repo, so I assumed conventions are enforced only in review.
- The pay page and the accounting OAuth flow live in another repo. Two things there need checking:
  - How `/pay/{invoice.number}` picks a business, given invoice numbers repeat across businesses.
  - How access tokens stay valid without refresh.