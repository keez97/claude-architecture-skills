# Architecture review: Fieldwork (whole repo)

## Verdict

The overall shape is right for three people and 200 businesses: a modular monolith, one database, a database outbox, and three short ADRs explaining why. The problems are where the code has drifted from those ADRs, and they land on your top two drivers. Payment recording can leave a customer charged with the invoice still showing unpaid, and tenant isolation depends on every query remembering a filter that three places already get wrong. Fix those two first; everything else is cheaper and less urgent.

## Basis

**Depth:** I read all of it (about 10,700 lines of source, 120 files) except `app/scheduling/rules.py`, which I only outlined because it is pure, tested and untouched for a year.

**Verification:** I could not run the test suite, because dependencies are not installed and the sandbox blocks installing them. Findings are checked by re-reading the cited code; the pricing figures in F3 come from running the two pricing modules directly.

**Git evidence:** 159 commits over the last 12 months were available and used.

**Drivers, from the README:**
1. Invoices and payments must be correct.
2. One business must never see another's data.
3. Adding an accounting integration should be routine (Sage next).
4. Three people must be able to operate it (ADRs 0001 and 0002).

**Assumptions I made, since nobody could answer:**
- The README's drivers and their order are current.
- ADR 0002 (outbox for all email and SMS) is still the goal. The Celery-removal commit said "sent by the services that raise them", but the ADR was written two months later.
- Job status `"complete"` is a mistake, not a distinct state.
- Invoices should follow the job's pricing rule (discount before tax). I believe that is the UK VAT treatment for unconditional discounts; confirm with an accountant.
- Paystream redelivers webhooks and accepts idempotency keys, as payment providers usually do.
- Nothing outside this repo refreshes accounting tokens. The `/pay/...` pages and deployment config live elsewhere.
- The customers repository/factory layering is not meant to spread to other modules.

I wrote these as a principles file at `docs/architecture/principles.md` (untracked, not committed). Correct anything there and a later review will pick it up.

## Findings

### F1 · A customer can be charged while the invoice stays unpaid, or be charged twice — confidence: high

**Evidence**
- `app/payments/service.py:95-141` charges the card, commits the payment, then updates the invoice in a second commit via `apply_payment` (`app/invoicing/service.py:302-317`). The same two-commit shape is at `service.py:176-178` and `258-259`, and `app/payments/webhooks.py:75-79` and `111-115`.
- `app/payments/provider.py:53-71` sends no idempotency key. On a timeout the user is told "try again shortly" (`service.py:119`), with no record of whether the charge happened.
- `webhooks.py:95-111` adds the refund amount with no check on the event or refund id.
- `invoice.paid_cents` is a running copy changed by `+=` and `-=` with no row lock (`invoicing/service.py:307`, `323`), and nothing reconciles it against the payments table.

**Why it matters**
Driver 1. A crash or database error between the two commits leaves a succeeded payment on an invoice that still shows its full balance, so it can be charged again. A retried timeout can double-charge. A redelivered refund event reduces the invoice's paid amount twice.

**Recommendation**
1. First step: make `apply_payment` and `apply_refund` "caller commits" helpers and call them before the single commit, so the payment and the invoice change together. Lock the invoice row with `with_for_update`, as `app/core/sequences.py:24` already does.
2. Write a pending `Payment` row before calling the provider and send its id as the idempotency key.
3. Store processed refund ids under a unique constraint.

**Cost / risk**
Step 1 touches three files with no migration. Steps 2 and 3 need one migration and change the charge flow, which needs careful testing.

**Not verified**
Whether Paystream supports idempotency keys and how it redelivers events.

### F2 · Tenant isolation rests on every query remembering the filter, and three already don't — confidence: high

**Evidence**
- `app/search/service.py:167` matches a typed reference with no `business_id`. References are numbered per business (ADR 0003), so `INV-00042` returns every business's hit, and the title carries the customer name and invoice total (`service.py:102-103`).
- `app/reports/queries.py:193-213` (the per-part half of parts usage) has no `business_id` filter.
- `app/reports/router.py:40-47` passes the `sort` query parameter straight into SQL at `queries.py:49`, so any owner or office user can inject SQL.
- `tests/test_tenancy.py` covers three service getters and nothing in search or reports.

**Why it matters**
Driver 2. ADR 0001 says boundaries are "held by review"; for tenancy, review has already missed three in the two modules that write their own SQL.

**Recommendation**
1. First step: fix the three — add the filter in two places and whitelist the sort columns.
2. Add a tenancy sweep test: seed two businesses with identical references, call every GET endpoint as one, and assert nothing of the other's comes back.
3. Then add PostgreSQL row-level security keyed on a per-transaction setting as the backstop. It is the only guard that also covers raw SQL in reports.

**Cost / risk**
Step 1 is three small edits. Step 2 is one test file. Step 3 is a migration plus a change in `get_db`; tests run on SQLite and will not exercise it.

**Not verified**
Whether either leak has been hit in production.

### F3 · Quotes and invoices compute tax and discount by different rules — confidence: high on the mechanism, medium on which rule is right

**Evidence**
- `app/jobs/pricing.py:50-70` discounts each line, then taxes it, rounding per line.
- `app/invoicing/totals.py:32-56` taxes the undiscounted amount, discounts the gross, and rounds once.
- Running both on the same lines:

| Case | Quote/job total | Quote/job VAT | Invoice total | Invoice VAT |
|---|---|---|---|---|
| 7 × £3.33, 15% discount, 20% VAT | £23.80 | £3.99 | £23.78 | £4.66 |
| £171.50, 10% discount, 20% VAT | £185.22 | £30.87 | £185.22 | £34.30 |

- The invoice VAT figure goes to QuickBooks as `TotalTax` (`app/integrations/export.py:143`), while reports use the job figures (`app/reports/queries.py:39-41`).
- The two files changed together in 6 commits.

**Why it matters**
Driver 1. The customer's invoice can differ from the accepted quote by pence, and the VAT sent to accounting disagrees with your own reports whenever there is a discount.

**Recommendation**
Use one calculation. Have invoicing call `jobs_service.estimate_totals`, as quotes already do (`app/quotes/service.py:36-49`), and delete `compute_totals`. First step: a test asserting that an invoice raised from a job has the job's four figures across a table of cases.

**Cost / risk**
Two files. New invoices with discounts will show different VAT; already-sent invoices keep their stored totals and should not be recomputed.

**Not verified**
The VAT rule itself.

### F4 · Finished jobs can disappear from the unbilled-work report, because four modules write job status — confidence: high

**Evidence**
- `app/scheduling/service.py:457` sets `job.status = "complete"`; everywhere else it is `"completed"` (`app/jobs/service.py:289`, `app/reports/queries.py:45`, `66`, `86`).
- `tests/test_scheduling.py:101-102` checks only `completed_at`, so nothing catches it.
- Job status is also written at `scheduling/service.py:270`, `383`, `420`; `app/invoicing/service.py:191`, `293`, `315`; and `app/payments/webhooks.py:121`.
- There is no list of valid statuses anywhere.
- A card refund moves a paid job back to invoiced (`webhooks.py:116-122`); a manual refund does not (`app/payments/service.py:259`).
- `invoicing/service.py` and `jobs/models.py` changed together in 13 commits.

**Why it matters**
Driver 1 and ADR 0001 rule 2. A job finished through the crew's visit flow is missing from unbilled work, revenue and the dashboard until someone invoices it, so work can go unbilled.

**Recommendation**
The ADR stands; the code gives way. Put the transitions in `app/jobs/service.py` as "caller commits" functions with a `JOB_STATUSES` constant, and have the other three modules call them. First step: fix the one word and add a migration that updates existing `'complete'` rows.

**Cost / risk**
Four files and one data migration. The behaviour change is limited to the refund inconsistency.

**Not verified**
How many production rows have `'complete'`.

### F5 · A text-gateway outage stops bookings, and failed messages are silent — confidence: high

**Evidence**
- Five of seven send sites call the clients inside the request before commit: `app/scheduling/service.py:291`, `352`, `403`; `app/jobs/service.py:301`; `app/customers/service.py:50`. Only invoice emails and receipts use the outbox.
- `app/notifications/sms.py:50-54` has no timeout.
- The jobs email was added in May 2026, two months after ADR 0002.
- After six attempts a message is marked `failed` (`app/core/outbox.py:75-77`) and nothing lists or alerts on it.
- An unknown message kind, such as web deployed before the worker, fails the same way after 930 seconds of backoff.

**Why it matters**
ADR 0002 and driver 4.
- If the SMS gateway errors, booking, moving and cancelling visits roll back.
- If it hangs, each request holds one of 10 database connections (`app/core/config.py:17-18`).
- If the send succeeds and the commit fails, the customer is told about a booking that does not exist.
- The silent `failed` state repeats the outage the ADR was written to prevent: invoice emails not sent and nobody knowing.

**Recommendation**
Finish the migration.
- First step: add the SMS handlers to `app/notifications/service.py`, move scheduling's three sites to `outbox.enqueue`, and add a timeout in `sms.py`.
- Then move the two emails.
- Add a count of failed messages somewhere the on-call person looks.

**Cost / risk**
Four files. Texts arrive a few seconds later. Payloads must carry ISO strings rather than datetimes.

### F6 · Adding Sage means editing provider branches across three modules, and exports can duplicate — confidence: high on the branches, medium on tokens

**Evidence**
- Provider `if/elif` branches sit in 12 functions:
  - five in `app/integrations/export.py`
  - three in `status_map.py`
  - two in `webhooks.py`
  - `app/invoicing/service.py:345-350`
  - `app/reports/queries.py:219-226`
- `refresh_token` and `token_expires_at` are stored (`app/integrations/models.py:21-22`) and never read.
- `app/integrations/service.py:128-149` creates the remote invoice, commits, then sets `external_id` in a second commit. A failure in between passes the guard at line 115 on retry.
- `export_pending` makes up to 100 exports of two or three calls each, at a 20-second timeout, inside one web request (`service.py:21`, `153-170`).

**Why it matters**
Driver 3, and driver 1 for duplicates. A third provider would touch all 12 sites. A retried export creates a second invoice in the customer's books.

**Recommendation**
Do this before starting Sage.
- Introduce one adapter per package, covering contact and invoice push, fetch, status mapping, webhook verification, invoice URL and settled labels, behind a registry keyed by provider name. First step: move the pure `status_map` and `webhooks` functions, which are already tested.
- Set `external_id` in the same commit as the export record.

**Cost / risk**
A refactor of about five files with existing tests as cover. No schema change.

**Not verified**
Whether the client app re-posts connections to refresh tokens.

## Suggested order

1. **F2 step 1 and F4's one-word fix.** A handful of small edits that close live leaks and a live billing gap.
2. **F1 step 1.** Single transaction for payment and invoice; no migration.
3. **F2's sweep test**, so the leaks stay closed.
4. **F3.** Settle the VAT rule with an accountant first.
5. **The rest of F1** (idempotency key, refund ids), then **the rest of F4** (transition functions). Do F4 after F1, since both touch `apply_payment`.
6. **F5**, scheduling first.
7. **F6**, timed to land before Sage work begins.
8. **Row-level security** from F2, last.

## Deliberately not recommending

- **Splitting services or the database.** ADR 0001's reasoning holds at this size.
- **A broker or task queue.** The outbox is enough; the problem is that it isn't used everywhere.
- **Breaking up `app/scheduling/rules.py`** (1,291 lines). It is pure, tested and had no commits in 12 months.
- **Removing the customers repository, factory and mappers.** There is one implementation and no test double, so it is more structure than needed, but stripping it buys little. Just don't copy it.
- **Merging quotes and jobs.** They import each other lazily and changed together in 11 commits, but the two-way sync is inherent to the product.
- **Incremental search indexing.** The 15-minute job re-reads every record of every business; that is fine now. Revisit when the logged run time nears the interval.
- **Async endpoints, caching, or object storage for attachments.** Nothing in the drivers calls for them yet.

## Worth preserving

- The outbox itself: enqueue in the caller's transaction, `SKIP LOCKED` claims, backoff.
- `business_id` as the second argument everywhere, with 404 for another tenant's record.
- Audit entries written in the same transaction as the change.
- Per-business sequences with a row lock.
- Integer pence and half-up Decimal rounding in one place.
- Rules kept pure in `rules.py`, with loading and saving in `service.py`.
- The single outbound recorder in `tests/conftest.py`.
- Signed, time-bounded payment webhooks and hashed bearer tokens.

## Noticed in passing

- **Config bypass:** `worker/outbox_worker.py:21-23` reads `DATABASE_URL` from the process environment with default database `fieldwork_dev`, while the web app reads `.env`. Following the README locally, the worker polls a different database. `app/payments/provider.py:11-12`, `app/notifications/sms.py:12-14` and `app/attachments/storage.py:8-9` bypass `Settings` the same way.
- **Tokens in plain text:** accounting access and refresh tokens are stored unencrypted (`app/integrations/models.py:20-21`).
- **QuickBooks contact matching:** customers are matched by display name (`app/integrations/export.py:157`), so two customers with the same name share one contact.
- **Stock race:** `stock_on_hand` is updated without a lock (`app/parts/service.py:30`, `172`), so two simultaneous uses can oversell.
- **Double booking:** nothing at the database level stops two concurrent bookings for the same crew member and time.

## Not covered

- The running system: production data, logs, and actual webhook behaviour.
- Deployment and CI, which are not in this repo, so rollback after a migration is unassessed.
- The frontend and the public `/pay/{invoice number}` pages. Invoice numbers repeat across businesses, so check how that page finds the right one.