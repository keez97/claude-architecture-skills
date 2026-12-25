**Verdict:** the architecture (modular monolith, shared-database tenancy, outbox) is right for three engineers and 200 tenants, and I would not restructure it. What needs fixing is that its three written rules are broken in specific places, and those breaks are already causing data leaks, a status bug and unsafe payment state.

I could not run the test suite: dependencies aren't installed and the package index is blocked here. Only the pricing comparison in item 4 was executed; everything else is from reading the code, and I have not seen production data.

## Fix now (each is small)

1. **Cross-tenant leaks.** There are three, and `tests/test_tenancy.py` covers only customers, jobs and invoices.
   - `app/search/service.py:167`: the exact-reference lookup has no `business_id` filter. Searching `J-000001` returns every business's match, with customer name and invoice total in the title; references repeat across businesses by design.
   - `app/reports/queries.py:193`: the per-part half of the parts report has no `business_id` filter, so it aggregates every tenant's SKUs, costs and prices.
   - `app/reports/router.py:47`: the `sort` query parameter is interpolated straight into `ORDER BY` (`queries.py:49`). That is SQL injection, open to any owner or office user.

2. **Job status typo.** `app/scheduling/service.py:457` sets `job.status = "complete"`; everywhere else it is `"completed"`.
   - Jobs finished through the visit flow are missing from the unbilled-work report, the dashboard and revenue until someone invoices them, and cannot be reopened.
   - The test only checks `completed_at`.
   - Check production with `SELECT count(*) FROM jobs WHERE status = 'complete'`, then backfill.

3. **Payment state can drift from invoice state.**
   - **Refund webhook:** `app/payments/webhooks.py:95` is not idempotent. A redelivered `charge.refunded` adds the refund again and pushes the invoice's `paid_cents` down twice.
   - **Split transactions:** the payment row and the invoice balance are committed separately (`app/payments/service.py:139-141`, same pattern at 176 and in the webhook). A crash between them leaves a succeeded payment on an unpaid invoice.
   - **No locking:** nothing locks the invoice row, so two concurrent payments can both pass the balance check.
   - **Double charge:** card charges carry no idempotency key, and a timeout tells the user to "try again shortly".
   - **Webhook secrets:** they default to `""` and nothing refuses to start without them.
   - **Fix:** one transaction per payment event with the invoice locked, a unique processed-event table, and a pending payment row written before the charge.
   - **Check:** compare each invoice's `paid_cents` with the sum of `amount_cents - refunded_cents` over its succeeded and refunded payments.

4. **Two pricing engines disagree.** Quotes and jobs use `app/jobs/pricing.py` (per line, discount then tax); invoices use `app/invoicing/totals.py` (whole invoice, tax then discount).
   - For a £100 line with 10% discount and 20% VAT, the quote shows VAT £18.00 and the invoice shows VAT £20.00, both totalling £108.00.
   - The Xero export sends full-rate lines plus an untaxed discount line, and QuickBooks gets `tax_cents`, so the higher VAT figure is what reaches the accounting package.
   - In 20,000 synthetic invoices, about half differed from the job total by 1–5p, and a third had printed figures that do not add up to their own total.
   - Pick one rule and one engine; this needs an accountant's sign-off.

## Fix next (weeks)

5. **Most notifications bypass the outbox.** Only invoice emails and receipts use it. Five call sites send inside the request before commit: `scheduling/service.py:291, 352, 403`, `jobs/service.py:301`, `customers/service.py:50`.
   - A gateway error turns a booking into a 500 and rolls it back after the crew member may already have been texted.
   - The SMS call has no timeout.

6. **Four modules write `job.status`.** Invoicing and the payments webhook import `app.jobs.models` directly; scheduling mutates the job it gets from the jobs service.
   - Item 2 is the result. So is this: a card refund moves the job back to `invoiced`, a manual refund does not.
   - Move every transition into functions in `jobs/service.py`.

7. **Accounting providers, before Sage.**
   - **Provider branching:** `if xero / elif quickbooks` appears at about a dozen sites across `export.py`, `status_map.py`, `webhooks.py`, `invoicing/service.py:345` and `reports/queries.py:219`. Put one provider interface behind a registry.
   - **Token refresh:** `refresh_token` and `token_expires_at` are stored but never read, so nothing refreshes tokens.
   - **Duplicate exports:** export commits the remote create and the local "exported" mark separately, so a crash between them re-exports.
   - **Bulk export:** it runs up to 100 invoices synchronously inside one request.
   - **Token storage:** access tokens are stored in plain text.

8. **Guard rails.** The rules are "held by review" and that has not held.
   - Add a two-business test that hits every list, search and report endpoint.
   - Add an import check for module boundaries.
   - Add a Postgres test run that applies the migrations; tests use SQLite and `create_all` today, so locking and migrations are untested.
   - There is no CI config in the repo.

## Later

- **Config:** four files read `os.environ` instead of `settings`. Locally, `.env` values for SMS, payments and attachments are ignored, and the worker defaults to a different database (`fieldwork_dev`) from the web app.
- **Auth:** there is no login throttling.
- **Attachments:** uploads are read fully into memory before the size check.
- **Pay link:** the link in invoice emails uses the invoice number, which is not unique across businesses, and nothing in this repo serves it.

## Leave alone

- The three ADR decisions, synchronous endpoints, raw-SQL reports and the 15-minute search rebuild.
- The scheduling rules.
- The `customers` module's extra repository and mapper layers: odd one out, but harmless. Don't copy it and don't rip it out.

## Assumptions

- The README and ADRs describe current intent, and the README's three priorities are the ones to rank against.
- Production runs as in `docker-compose.yml`: Postgres, with all settings and webhook secrets in the container environment.
- Tenants are mostly UK VAT-registered, where VAT is due on the discounted price.
- Paystream redelivers webhooks and supports idempotency keys; there are no provider docs in the repo.
- Xero and QuickBooks access tokens are short-lived. If the front end refreshes them and re-posts the connection, the token-refresh point in item 7 shrinks.
- CI and the customer-facing pay page live outside this repo, if they exist.