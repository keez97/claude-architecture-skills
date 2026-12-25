# Architecture review: Fieldwork (whole repo)

## Verdict

The overall shape is right for three engineers: one deployable, one database, a database outbox, and a tenant column. The problems are places where the code has drifted from the ADRs, and they hit your top two drivers directly. A card can be charged without the invoice being updated, two queries return other businesses' data, and quotes and invoices are priced by two different calculations that disagree by pennies. Fix the two tenant leaks and the job-status spelling first (each is a few lines), then make payment recording atomic.

## Basis

- **Depth:** I read all of it (about 10,700 lines of source across 120 files) and re-opened every cited location before writing this.
- **Drivers**, from the README's "What matters most":
  1. Invoices and payments are correct.
  2. No business sees another's data.
  3. Adding accounting integrations is routine.
  4. Operable by three people (my reading of ADRs 0001 and 0002).
- **Principles:** ADRs 0001–0003 and `CLAUDE.md`.
- **Git evidence:** 159 commits over 12 months from three authors.
- **Not run:** the test suite (SQLAlchemy isn't installed in this sandbox). The pricing figures in F3 come from re-implementing the two functions.

**Assumptions, since nobody could answer:**
- The README drivers and their order are current.
- Where ADRs and code disagree, the ADR is the intent and the code gives way.
- Sage is near-term work.
- Production mirrors `docker-compose.yml`; nothing in the repo shows the deploy or CI.
- Paystream can deliver a webhook more than once.
- The repository/mapper layering in `app/customers` is not the target for other modules (1 of 16 modules, in no ADR).

I wrote these to `docs/architecture/principles.md` (uncommitted) so they can be corrected.

## Findings

### F1 · A card can be charged without the invoice knowing, and a refund can be applied twice (confidence: high)

**Evidence**
- `app/payments/service.py:96-141` charges the card, commits the `Payment`, then calls `invoicing_service.apply_payment` in a second transaction. Manual payments (`:176-178`) and the webhook (`app/payments/webhooks.py:75-79`) have the same shape.
- If the second step fails, a webhook retry hits `status != "pending"` and returns `already_recorded` (`webhooks.py:61-62`), so nothing repairs it.
- `create_charge` sends no idempotency key (`app/payments/provider.py:53-71`). A timeout becomes "try again shortly" (`service.py:118-119`), and a charge the provider has that we don't is dropped as `unknown_payment` (`webhooks.py:59-60`).
- `_on_charge_refunded` adds the amount on every delivery, and no event id is stored (`webhooks.py:95-111`).
- `apply_payment` does `paid_cents += amount` in Python with no row lock (`app/invoicing/service.py:304-307`).

**Why it matters:** Driver 1. If the request dies between the two commits, the customer has paid and been emailed a receipt, but the invoice still shows the full balance and can be charged again.

**Recommendation**
1. First step: make `apply_payment` and `apply_refund` "caller commits" helpers, and call them before the one commit that writes the `Payment`. ADR 0001 kept one database precisely for this.
2. Lock the invoice row when taking a payment.
3. Store the provider event id with a unique constraint.
4. Write the `Payment` as pending before calling the provider, and pass its id as the idempotency key.

**Cost / risk:** Two modules and one migration. It touches the money path, so write the failure-case tests first.

**Not verified:** Whether Paystream supports idempotency keys, and its redelivery behaviour.

### F2 · Two queries return other businesses' data, and nothing would catch a third (confidence: high)

**Evidence**
- `app/search/service.py:167` matches a typed reference with no `business_id` filter. References are numbered per business (ADR 0003), so searching `INV-00042` returns every tenant's invoice 42, with customer name and total in the title (`:102-103`).
- `app/reports/queries.py:193-213`: the per-part half of the parts usage report has no `business_id` filter, so it shows all tenants' SKUs, costs and prices.
- `tests/test_tenancy.py` covers customers, jobs and invoices only.
- I checked every other `select` and raw SQL statement. The remaining unfiltered ones are the pre-login and webhook lookups that ADR 0003 allows.

**Why it matters:** Driver 2. The rule is held by each author remembering a `where` clause, and it has already failed twice.

**Recommendation**
1. Fix both queries now.
2. Turn `test_tenancy.py` into a sweep: seed two businesses, call every read endpoint as one, and fail if any id or name from the other appears. That covers raw SQL too.
3. Don't add row-level security yet. Do it if the sweep ever catches another leak.

**Cost / risk:** Two one-line fixes and one test file.

### F3 · A quote and its invoice are priced by different rules and can differ by pennies (confidence: high)

**Evidence**
- `app/jobs/pricing.py:50-70` rounds per line and charges tax after discount.
- `app/invoicing/totals.py:32-56` rounds once and takes the discount off the amount including tax.
- Re-implementing both: on 20,000 random multi-line jobs, the totals differed in 12,025, by up to 4p.
- On a £209 job with 10% discount, the job shows VAT £37.62 and discount £20.90. The invoice shows VAT £41.80 and discount £25.08. The total is the same.
- The two files changed together in 6 commits (75%).
- Reports sum the job figures (`app/reports/queries.py:39-41`), while the exports send the invoice figures.

**Why it matters:** Driver 1. The customer accepts one figure and is invoiced another, and the VAT on the invoice disagrees with the VAT in the revenue report.

**Recommendation:** Keep one calculation. I'd keep the job rule: it's the one the customer already saw, and its line figures add up. First step: have `invoicing._retotal` call `jobs_service.estimate_totals`, as quotes already do. Sent invoices aren't retotalled, so history stays as issued.

**Cost / risk:** `totals.py`, its tests, and the discount line in `app/integrations/export.py:90-99` and `:128-135`.

**Not verified:** Which VAT treatment your accountant wants. That's the fact that would change my answer.

### F4 · Job status is written by four modules, and one spells it differently (confidence: high)

**Evidence**
- ADR 0001 rule 2 says no module changes fields on another's records.
- `job.status` is set in:
  - `app/scheduling/service.py:270`, `:383`, `:420`, `:457`
  - `app/invoicing/service.py:191`, `:293`, `:315`
  - `app/payments/webhooks.py:121`
- `scheduling/service.py:457` writes `"complete"`. Everything else uses `"completed"`.
- `app/reports/queries.py:45`, `:66` and `:86` filter on `'completed'`.
- `invoicing/service.py` and `jobs/models.py` changed together in 13 commits (87%).

**Why it matters:** Driver 1. A job finished by the crew closing their visit never appears in the unbilled-work report or in revenue until someone invoices it, and it can't be reopened (`app/jobs/service.py:331`). It also skips the completion email.

**Recommendation**
1. First step: fix the string and add a data migration for existing `'complete'` rows.
2. Then give `jobs/service.py` "caller commits" transition functions (scheduled, completed, invoiced, paid, and the reversals), and have the three modules call them.

**Cost / risk:** Four files. Behaviour should not change beyond the fix.

**Not verified:** How many production rows have `'complete'`.

### F5 · Most messages still bypass the outbox, so a slow SMS gateway blocks booking (confidence: high)

**Evidence**
- Only two message kinds go through the outbox (`app/notifications/service.py:44-47`).
- Five sites send inside the request, before commit:
  - `app/jobs/service.py:301`
  - `app/customers/service.py:50`
  - `app/scheduling/service.py:291`, `:352`, `:403`
- `send_sms` has no timeout (`app/notifications/sms.py:50-54`).
- The outbox gives up after six attempts, which is about 15 minutes of backoff (`app/core/outbox.py:75-79`). Nothing reads the failed status.

**Why it matters:** ADR 0002, driver 4.
- If the crew text sends and the customer text fails, the booking rolls back but the crew member has already been told to go.
- A mail relay outage longer than 15 minutes silently drops invoice emails, which is the outage ADR 0002 was written about.

**Recommendation:** Finish the migration, starting with the three scheduling sites. Log at error level when a message is marked failed, and lengthen the retry window to hours.

**Cost / risk:** Three services, plus generic `sms` and `email` handlers. Tests that assert on `outbound.texts` will need to run the worker step.

### F6 · Adding Sage means editing 12 provider branches across three modules (confidence: high)

**Evidence**
- Provider `if/elif` chains live in:
  - `app/integrations/export.py` (5 functions)
  - `app/integrations/status_map.py` (3 functions)
  - `app/integrations/webhooks.py` (2 functions)
  - `app/invoicing/service.py:345-350`
  - `app/reports/queries.py:219-226`
- The QuickBooks commit (`108c006`) touched 7 files in 3 modules.
- Separately, `app/integrations/service.py:128-149` creates the remote invoice and then records the external id in a later commit. A failure in between leaves the invoice "unexported", and the next batch creates it again.

**Why it matters:** Driver 3. A branch missed in `reports` or `invoicing` fails only at runtime for Sage customers. The duplicate is driver 1.

**Recommendation:** Before starting Sage, put one module per provider behind a registry dict, each exposing the same functions. First step: move the invoice URL and the settled/unsettled labels into `integrations`. Then commit `mark_exported` together with the export record.

**Cost / risk:** A rewrite of `integrations` internals with no behaviour change. The existing integration tests cover it.

**Not verified:** Whether Xero or QuickBooks reject a duplicate invoice number.

### F7 · Four files bypass settings, so the worker and web can use different databases (confidence: medium)

**Evidence**
- `os.environ` is read directly in:
  - `worker/outbox_worker.py:21-25`
  - `app/notifications/sms.py:12-14`
  - `app/payments/provider.py:11-12`
  - `app/attachments/storage.py:8-9`
- The worker's default database is `fieldwork_dev`; settings default to `fieldwork` (`app/core/config.py:16`).
- `.env` is loaded only by `Settings`.
- Under compose, `.env.example` sets `ATTACHMENTS_DIR=./var/attachments`, which is not the mounted volume (`docker-compose.yml:21-22`).

**Why it matters:** Driver 4. Following the README locally, the worker polls an empty database and no email arrives. Under compose, uploads land outside the volume.

**Recommendation:** Move these settings into `Settings`, and have the worker use `app.core.db`. Fail at startup in production if a webhook secret or API key is empty.

**Cost / risk:** Five files.

**Not verified:** Production's actual environment.

## Suggested order

1. **Today:** the two tenant filters (F2), the `"complete"` string (F4 first step), and the report sort whitelist (see "Noticed in passing"). All are a few lines.
2. **F1**, then **F3**. Both are money. F3 needs the accountant's answer, so ask now.
3. **The tenancy sweep test** (rest of F2), so the fixes stay fixed.
4. **F6 before any Sage work starts.** If Sage is already scheduled, move it ahead of step 3.
5. **F5, then the rest of F4.** F5's scheduling change is easier once F4's transition functions exist.
6. **F7** whenever someone is next in the worker.

## Deliberately not recommending

- **Unwinding the `customers` repository, factory and mappers.** It has one backend and no test double, and adding a field touches five files (`0108a6b`). But it works and is contained. Don't copy it to other modules; flatten it when the module next needs real work.
- **Splitting `app/scheduling/rules.py`** (1,291 lines). It is pure, tested, and unchanged in 12 months.
- **A real task queue, cache, or object storage.** ADRs 0001 and 0002 reason correctly for this scale.
- **Removing the `jobs` ↔ `quotes` deferred imports.** The two genuinely co-own the quote-to-job lifecycle, and both go through services.
- **Incremental search indexing.** A full rebuild every 15 minutes is fine at 200 tenants.

## Worth preserving

- Invoice numbers are taken under a row lock in the same transaction as the invoice (`app/core/sequences.py`), so there are no gaps.
- Audit entries are added to the caller's transaction and never commit on their own.
- Routers are thin, and `business_id` always comes from the token.
- Reporting's read-only SQL exception is honoured: nothing in `queries.py` writes.
- One recorder stands in for every third-party API in the tests.

## Noticed in passing

- `app/reports/router.py:40-47` interpolates the `sort` query parameter into `ORDER BY` (`app/reports/queries.py:49`). This is SQL injection by any signed-in reader.
- Webhook secrets default to an empty string (`app/core/config.py:37`, `:41`, `:43`), so an unset one accepts forged signatures.
- Accounting `refresh_token` is stored but never used, and access tokens are stored in plain text (`app/integrations/models.py:20-22`).
- `assign` checks the diary without a lock, so two simultaneous bookings can overlap.

## Not covered

- The production environment, deploy pipeline, backups and monitoring: none of it is in the repo.
- The front end.
- The behaviour of the real Paystream, Xero and QuickBooks APIs.