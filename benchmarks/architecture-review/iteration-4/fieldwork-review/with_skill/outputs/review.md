# Architecture review: Fieldwork (whole repo)

## Verdict

The overall shape is right for a three-person team and I would not restructure it: one deployable, one database, modules behind `service.py`, an outbox instead of a broker. The problems are in the places where the code does not follow its own ADRs, and they land on your top two stated priorities.

- **Payments:** a card can be charged with no record, and an invoice balance can drift from its payments.
- **Tenant isolation:** two queries return other businesses' data today, and one report endpoint is open to SQL injection.

Fix those two first; everything else is cheaper and can follow.

## Basis

**Depth.** I read all of it (about 10,700 lines of source in 120 files), except `app/scheduling/rules.py`, which I only skimmed. I used 12 months of git history (159 commits).

**Drivers**, from the README's "What matters most" and the three ADRs:
1. Invoices and payments must be correct.
2. One business must never see another's data.
3. Adding an accounting integration (Sage next, then FreeAgent) should be routine.
4. Three people can run it and nothing is lost silently (my inference from ADR 0001 and 0002).

**Assumptions**, since nobody could confirm:
- Quote, job and invoice should show the same figures, with the discount taken before VAT.
- Moving all email and SMS onto the outbox is still the intent; ADR 0002 has no exceptions.
- Nothing outside this repo refreshes Xero or QuickBooks tokens.
- The customers repository layering is a one-off, not the target pattern.
- Production migrations run from a checkout, not from the image.

**Limits.**
- I could not run the test suite: `fastapi` is not installed in this sandbox, and I did not install it.
- I could not read the Claude memory directory (permission denied), so no earlier preferences were applied.

I wrote the drivers, principles and open questions to `docs/architecture/principles.md` (uncommitted), all marked unconfirmed so you can correct them.

## Findings

### F1 · A card can be charged with no record, and invoice balances can drift from payments — confidence: high

**Evidence**
- `app/payments/service.py:96-142` charges the card first, then commits the payment, then calls `apply_payment`, which commits the invoice balance separately (`app/invoicing/service.py:302-317`). Manual payments, the webhook path and refunds follow the same pattern.
- The charge carries no idempotency key (`app/payments/provider.py:53-71`). A timeout returns "try again shortly" (`service.py:118-119`) even though the charge may have gone through.
- `paid_cents += amount` runs with no row lock; `with_for_update` appears only in `sequences.py` and `outbox.py`.
- `_on_charge_refunded` (`app/payments/webhooks.py:95-123`) has no duplicate check, so a redelivered event subtracts the refund twice.

**Why it matters** (driver 1)
- If the process dies between the two commits, the customer has paid and the invoice still shows the full balance.
- A provider timeout followed by a retry charges the customer twice.
- Two payments arriving together (a pay-link webhook and a manual entry) can overpay or lose one update.

**Recommendation**
1. First step: make `apply_payment` and `apply_refund` "caller commits" helpers, call them before the payment's commit, and lock the invoice row when loading it for payment.
2. Then write the `Payment` as `pending` before calling the provider, send its id as the idempotency key, and let the existing `charge.succeeded` handler confirm it.
3. Store processed webhook event ids so redeliveries are ignored.

**Cost / risk.** Step 1 touches two files and no schema. Steps 2 and 3 need one migration and change the charge flow, so they need careful tests.

**Not verified.** Whether Paystream accepts idempotency keys or redelivers events; behaviour under real concurrency (tests run on SQLite).

### F2 · Two queries return other businesses' data, and nothing would catch a third — confidence: high

**Evidence**
- `app/search/service.py:167` matches an exact reference with no `business_id` filter. References are numbered per business (ADR 0003), so searching `J-000123` returns every tenant's job title, or an invoice's customer name and total.
- `app/reports/queries.py:193-213`, the per-part half of the parts report, has no `business_id` filter.
- `app/reports/router.py:40-47` puts the `sort` query parameter straight into `ORDER BY` (`queries.py:49`), which is SQL injection across all tenants.
- `tests/test_tenancy.py` covers customers, jobs and invoices only.

**Why it matters** (driver 2). Isolation depends on every query remembering the filter. Both leaks are in the two places that step outside the ORM-per-module pattern, and the tests would not notice either.

**Recommendation**
1. First step: fix the two queries and whitelist `sort` against the six column names.
2. Then extend `test_tenancy.py` to seed two businesses and assert every list, search and report endpoint returns nothing from the other.
3. I would not add PostgreSQL row-level security now, because tests run on SQLite and could not exercise it. A third leak after the test exists would change my mind.

**Cost / risk.** Three small edits plus one test file; low risk.

### F3 · A quote and its invoice are calculated differently — confidence: high

**Evidence**
- `app/jobs/pricing.py:50-70` rounds per line and takes the discount before tax.
- `app/invoicing/totals.py:32-56` taxes first, takes the discount off the gross and rounds once.
- For £100 with a 10% discount at 20% VAT, the job shows discount £10, VAT £18; the invoice shows VAT £20, discount £12.
- I ran both functions on 160 input combinations: the total differed by a penny in 74, and some figure differed in 147.
- The two files change together (6 shared commits, 75%).

**Why it matters** (driver 1)
- The customer accepts a quote for one figure and is invoiced another.
- The VAT printed on the invoice, and sent to Xero and QuickBooks, is not the VAT on the discounted amount.
- Revenue reports read the job's figures, so reported tax does not match invoiced tax.

**Recommendation.** Use one calculation in `app/core`, with `pricing.py`'s order (discount, then tax), called by both modules. First step: a test that prices the same lines both ways and asserts equality, then switch `_retotal` to the shared function. Already-sent invoices keep their stored figures.

**Cost / risk.** Two modules and the Xero/QuickBooks payload builders (the discount line changes). The VAT treatment needs your accountant's or product owner's confirmation before it ships.

### F4 · Job status is written by four modules, and one writes a value nothing else recognises — confidence: high

**Evidence**
- Besides `jobs/service.py`, job status is set in `scheduling/service.py` (lines 270, 383, 420, 457), `invoicing/service.py` (191, 293, 315) and `payments/webhooks.py:121`.
- `scheduling/service.py:457` sets `"complete"`; everywhere else it is `"completed"`. There is no list of job statuses, and the test only checks `completed_at`.
- `reports/queries.py:45,66,86` filter on `'completed'`.
- A card refund moves the job back from `paid` (`webhooks.py:116-122`); a manual refund does not (`payments/service.py:259`).
- `invoicing/service.py` and `jobs/models.py` share 13 commits (87%).

**Why it matters** (driver 1, and ADR 0001 rule 2). A job finished from a visit never appears in the unbilled-work report or the revenue reports, so finished work can go uninvoiced.

**Recommendation**
1. First step: fix the one word, and add a migration that updates existing `complete` rows.
2. Then give `jobs/service.py` "caller commits" transition functions (`mark_scheduled`, `mark_invoiced`, `mark_paid`, `mark_unpaid`), validate against a `JOB_STATUSES` tuple, and have the other three modules call them.

**Cost / risk.** Step 1 is trivial. Step 2 touches four service files with no schema change.

### F5 · Most messages bypass the outbox, and failed outbox messages are dropped silently — confidence: high

**Evidence**
- Only `invoice_email` and `payment_receipt` go through the outbox. Direct sends are at `jobs/service.py:301`, `customers/service.py:50` and `scheduling/service.py:291, 352, 403`, all before the commit.
- `send_sms` has no timeout (`app/notifications/sms.py:50-54`).
- After six attempts a message is marked `failed` (`core/outbox.py:75-77`) and nothing reads that status. With the default 30-second base, the retries span 15.5 minutes.

**Why it matters** (driver 4, ADR 0002)
- An SMS gateway error makes booking, moving or cancelling a visit fail with a 500.
- A gateway hang holds the request and its database connection indefinitely.
- A mail-relay outage longer than 15 minutes loses invoice emails with only a warning in the log, which is the incident ADR 0002 was written to prevent.

**Recommendation**
1. First step: add a timeout to `send_sms`, and a handler plus `outbox.enqueue` for the three scheduling sites.
2. Then do the same for the two emails.
3. Lengthen the retry schedule to cover hours, and log failed messages at error level with a count the on-call person sees.

**Cost / risk.** Five call sites, the handler table and the tests that currently assert direct sends (`test_scheduling.py`, `test_jobs.py`, `test_customers.py`).

### F6 · Adding Sage means editing seven files in three modules — confidence: high on the spread, medium on tokens

**Evidence**
- Provider `if/elif` branches sit in `integrations/export.py` (5 functions), `status_map.py` (3), `webhooks.py` (2), `invoicing/service.py:345-350` and `reports/queries.py:219-226`.
- The QuickBooks commit (8af3860) touched 7 files across integrations, invoicing and reports.
- `refresh_token` and `token_expires_at` are stored and never read.
- `export_pending` pushes up to 100 invoices inside one HTTP request, each with a 20-second timeout.
- `export_invoice` creates the remote invoice, then records it in two separate commits (`integrations/service.py:128-149`).

**Why it matters** (driver 3). Each new provider is spread across functions that are easy to miss; a missed branch surfaces as a runtime `ExportError`. A crash between the remote create and the local record means the next run exports the invoice again.

**Recommendation.** Before starting Sage, give each provider one module exposing the same functions (contact payload, invoice payload, push, fetch, status mapping, webhook parsing, invoice URL, settled statuses) and a registry keyed by provider name. Move Xero first with no behaviour change, then QuickBooks. Separately, run exports through the outbox worker instead of the request.

**Cost / risk.** A rearrangement inside `integrations` plus two small call-site changes; the existing tests cover both providers.

**Not verified.** Whether tokens are refreshed elsewhere, and whether Xero rejects a duplicate invoice number.

## Suggested order

1. **F2 fixes**: the sort whitelist and two missing filters. These are small and are a live exposure.
2. **F4 step 1**: the one-word fix and data correction.
3. **F1 step 1**, then the idempotency work. This is the largest risk to real money.
4. **F3**: get the VAT question answered now, since it blocks the change.
5. **F5**: SMS timeout first, then move the sends.
6. **F6**: before Sage starts, not after.
7. **F4 step 2**: this pairs naturally with F1, since both touch the invoicing–jobs seam.

## Deliberately not recommending

- **Splitting services or the database.** ADR 0001's reasoning holds; the median commit touches one module.
- **Replacing the outbox with a queue.** It is the right size; it only needs to be used everywhere.
- **Refactoring `scheduling/rules.py`.** It is 1,291 lines, but pure, tested and untouched for a year.
- **Collapsing the customers repository, factory and mappers.** It is one interface with one implementation and no test double, and a new field means edits in about eight places. It works and changes rarely, so fold it into the standard shape only when a larger customers change comes up.
- **Row-level security, caching or async endpoints.** Nothing at this scale calls for them.

## Worth preserving

- The outbox design: same-transaction enqueue, `SKIP LOCKED` claims, backoff.
- Audit entries written in the caller's transaction.
- `business_id` as the second argument of every service function, taken only from the signed-in user.
- Integer pence and a single rounding helper.
- Gapless per-business numbering under a row lock.
- Routers that really are thin.
- The single `outbound` test recorder.

## Noticed in passing

- **Configuration is split.** `sms.py`, `payments/provider.py`, `attachments/storage.py` and `worker/outbox_worker.py` read `os.environ` directly, so they ignore `.env`. Following the README locally, the worker connects to `fieldwork_dev` while the app uses `fieldwork`.
- **The image cannot run migrations.** The `Dockerfile` copies `app`, `worker` and `scripts` but not `migrations/` or `alembic.ini`, and the README says migrations run as a release step.
- **Access tokens are stored in plain text** (`integrations/models.py:20-21`).
- **Attachment orphans.** `add_attachment` writes the file before the database row, so a failed commit leaves an orphan file.
- **`/healthz` does not touch the database.**

## Not covered

- The running system, production deployment, cron setup, backups and monitoring: none of it is in the repo, and there is no CI configuration.
- Whether the models match the migrations, since I could not run Alembic or the tests here.
- The frontend and crew app, which live elsewhere.