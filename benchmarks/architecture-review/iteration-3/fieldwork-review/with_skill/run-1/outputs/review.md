# Architecture review: Fieldwork (whole repo)

## Verdict

The overall shape is right for a three-person team: a modular monolith on one database with a database outbox, and I would not change it. The problems are places where the code has drifted from its own ADRs, and three of them hit your top two drivers today. Two queries return other businesses' data, payment recording can charge twice or leave a paid invoice showing unpaid, and quotes and invoices compute VAT differently. Fix those before anything structural.

I read all ~10,700 lines of source rather than sampling. I could not run the test suite (the sandbox blocked package installs), so every finding is confirmed by reading the code, and the totals finding also by running the two calculators.

## Basis

**Drivers, from the README:**
1. Invoices and payments must be correct.
2. One business must never see another's data.
3. Adding an accounting integration should be routine (Sage next, then FreeAgent).

**Principles:** ADRs 0001–0003 and `CLAUDE.md`.

**Git evidence:** 159 commits over 12 months from three authors, all still active.

**Assumptions I made because nobody was around:**
- The README's three drivers and their order are still current.
- Where the code and an ADR disagree, the ADR is the target and the code gives way.
- The repository/domain/mapper layering in `app/customers` is a one-off, not the intended direction.
- When a discount applies, discount-before-tax (the quote calculation) is the intended rule. Confirm this with whoever owns your VAT treatment.
- The payment provider accepts idempotency keys and sends unique event and refund ids.
- CI, the migration release step and the cron jobs live outside this repo; nothing here defines them.
- No growth driver beyond the ~200 businesses stated, so I raised no scale findings.

I recorded these in `docs/architecture/principles.md` (new, uncommitted) so later reviews start from them. Edit or delete it as you see fit.

## Findings

### F1 · Two queries return other businesses' data, and nothing would catch a third — confidence: high

**Evidence**
- `app/search/service.py:167`: the exact-reference lookup has no `business_id` filter. References are numbered per business, so searching `J-000001` returns that job from every business, with titles, customer names and invoice totals.
- `app/reports/queries.py:193-213`: the per-part half of the parts-usage report has no `business_id` filter, so it returns every tenant's SKUs, costs and prices.
- `app/reports/router.py:40-47` puts the `sort` query parameter straight into `ORDER BY {order_by}` at `app/reports/queries.py:49`. That is SQL injection, open to any owner or office user, and it bypasses tenancy entirely.
- `tests/test_tenancy.py` covers three service lookups. The search and parts-report tests use a single business.

**Why it matters**
Driver 2. The rule in ADR 0003 is enforced only by each author remembering it on each query.

**Recommendation**
1. Fix the three sites now. Use a whitelist of sort columns for the injection.
2. Add one test that seeds two businesses and walks every list, search and report endpoint, asserting nothing from the other business appears.
3. Then make the filter automatic for ORM queries with a session-level `do_orm_execute` hook, with the three lookups ADR 0003 names as explicit opt-outs. Raw SQL reports stay hand-written and are covered by the test in step 2.

**Cost / risk**
Step 1 is three small edits. Step 2 is one test file. Step 3 touches `app/core/db.py` and needs care around the webhook and sign-in paths.

**Not verified**
Whether either leak has been exercised in production.

### F2 · A payment can be charged twice, or taken and not shown on the invoice — confidence: high

**Evidence**
- `app/payments/service.py:96-142`: the card is charged, the payment row is committed, and only then is the invoice updated in a separate transaction (`:141`). The same split is in manual payments (`:176-178`) and the webhook (`app/payments/webhooks.py:75-79`).
- `app/payments/provider.py:53-71` sends no idempotency key. A timeout returns "try again shortly" (`service.py:119`) with no record of the attempt.
- `app/invoicing/service.py:307` does `paid_cents += amount` on an unlocked row, so two concurrent payments lose one.
- `app/payments/webhooks.py:95-115`: the refund handler has no duplicate guard and never looks at the event id.
- `app/invoicing/service.py:284` allows voiding an invoice while a payment link is still pending.

**Why it matters**
Driver 1. Concrete cases:
- The charge succeeds but the response times out; the user retries and the customer is charged twice.
- The process dies between the two commits; the payment exists but the invoice still shows the full balance and can be paid again.
- A refund webhook is redelivered; the invoice reopens with a balance nobody owes.

**Recommendation**
- Record the payment and update the invoice in one transaction. ADR 0001 kept one database for exactly this.
- Add caller-commits variants of `apply_payment` and `apply_refund` that lock the invoice row.
- For card charges, write a pending payment first and send its id as the idempotency key.
- Store processed webhook event ids under a unique constraint.
- First step: the caller-commits variants, used at the five call sites.

**Cost / risk**
`payments/service.py`, `payments/webhooks.py`, `invoicing/service.py` and one migration. It touches the money path, so it needs tests for each failure case.

**Not verified**
The provider's idempotency and webhook redelivery behaviour.

### F3 · A quote and its invoice show different VAT, and often different totals — confidence: high

**Evidence**
- `app/jobs/pricing.py:50-70` rounds per line and applies discount before tax.
- `app/invoicing/totals.py:32-56` rounds once and applies tax before discount.
- I ran both. For £100 at 10% discount and 20% VAT, the quote shows discount £10.00 and VAT £18.00; the invoice shows discount £12.00 and VAT £20.00.
- Across 20,000 random multi-line cases, the grand totals differed in 10,928, by pennies.
- The two files changed together in 6 commits (75% of the quieter file's changes).
- The invoice's VAT figure is what gets exported: `app/integrations/export.py:143`.

**Why it matters**
Driver 1. The customer accepts one figure and is billed another, and the VAT sent to the accounting package is the higher of the two.

**Recommendation**
Have one totals calculation, in one place, used by quotes, jobs and invoices. Given the assumption above, keep the discount-before-tax rule and choose one rounding policy. First step: a shared test table that both functions must satisfy, then delete one. Decide separately whether to re-total open draft invoices.

**Cost / risk**
Two files and their tests. Figures on existing invoices must not change, so apply it to new and draft invoices only.

**Not verified**
Which VAT treatment your accountants expect.

### F4 · Four modules write job status, and one writes a value the others don't recognise — confidence: high

**Evidence**
- Job status is set in `app/jobs/service.py`, `app/scheduling/service.py:270,383,420,457`, `app/invoicing/service.py:191,293,315` and `app/payments/webhooks.py:121`.
- Invoicing and payments import `app.jobs.models` directly, against ADR 0001 rule 2.
- `app/scheduling/service.py:457` sets `"complete"`; everywhere else uses `"completed"`.
- `app/reports/queries.py:45,66,86` filter on `'completed'`.
- `app/invoicing/service.py` and `app/jobs/models.py` changed together in 13 commits (87%).

**Why it matters**
Driver 1. A job finished through its last visit drops out of the unbilled-work and revenue reports, so finished work can go uninvoiced unnoticed. It also cannot be reopened (`app/jobs/service.py:331`). A second symptom: a manual refund never moves the job back from paid; only the webhook path does.

**Recommendation**
Give `jobs/service.py` the transition functions (scheduled, started, completed, invoiced, paid, reverted) with the status values defined once, and have the other three modules call them. First step: fix the typo with a data migration for existing `complete` rows, add the functions, and move scheduling over.

**Cost / risk**
Four service files. It is behaviour-preserving apart from the typo.

**Not verified**
How many production jobs currently have status `complete`.

### F5 · Most customer messages bypass the outbox — confidence: high

**Evidence**
- Two call sites enqueue: `app/invoicing/service.py:249` and `app/payments/service.py:38`.
- Five send directly inside the request, before commit: `app/scheduling/service.py:291,352,403`, `app/jobs/service.py:301` and `app/customers/service.py:50`.
- `app/notifications/sms.py:50` has no timeout.
- The outbox arrived in March 2026 for invoice emails, and the other senders were never moved.

**Why it matters**
ADR 0002 exists because lost messages caused two outages. Today:
- If the SMS gateway is slow, booking, moving or cancelling a visit hangs.
- If the gateway errors, the booking fails.
- If the commit fails after the send, the customer has been told about a booking that does not exist.

**Recommendation**
Finish the migration: add a handler per message in `app/notifications/service.py` and replace the five direct calls with `outbox.enqueue`. Do scheduling first. Also surface messages that reach `failed`; today nothing reports them.

**Cost / risk**
Four files. Messages arrive a few seconds later, which ADR 0002 already accepts.

### F6 · Adding Sage means editing twelve provider branches across three modules — confidence: high

**Evidence**
`if provider == "xero" / elif "quickbooks"` appears in:
- five functions in `app/integrations/export.py`
- three in `app/integrations/status_map.py`
- two in `app/integrations/webhooks.py`
- `app/invoicing/service.py:345-350`
- `app/reports/queries.py:219-226`

Separately, `app/integrations/service.py:128-149` creates the remote invoice and records `external_id` in a later transaction. A failure in between means the next export creates a duplicate in the accounting package.

**Why it matters**
Driver 3. Each new package is a change in invoicing and reports as well as integrations, and a missed branch fails at runtime.

**Recommendation**
Use one adapter per package (client, payloads, status mapping, webhook verification, invoice URL) behind a small interface, with a registry keyed by provider name. Two implementations exist and two are named, so the abstraction pays for itself. Do it before Sage, starting by moving Xero behind it unchanged. Set `external_id` in the same transaction as the export record.

**Cost / risk**
A reshuffle inside `app/integrations` plus two small edits outside. Existing integration tests should pass untouched.

**Not verified**
Nothing in the repo refreshes the stored access tokens (`app/integrations/models.py:20-22`); that may happen elsewhere.

### F7 · Customers carries a layering no other module uses — confidence: medium

**Evidence**
- `app/customers` has 10 files, against four in the standard shape.
- It has an abstract repository with one implementation, a factory with one backend (`app/customers/factory.py:12-14`), no test double, and three shapes of a customer joined by `mappers.py`.
- It was introduced in July 2025 and no other module has adopted it in 17 months.
- Adding billing address and notes touched five files (commit 571c76f).

**Why it matters**
Every customer field change costs more than elsewhere, and readers must learn a second pattern.

**Recommendation**
Collapse it to the standard shape the next time the module needs real work; don't schedule it on its own. This is only worth doing if my assumption holds that the layering is not the intended direction.

**Cost / risk**
Contained to one module, but every other module reads customers through `service.py`, so keep those signatures.

## Suggested order

1. **F1 step 1 and the F4 typo.** These are small edits to live defects against drivers 1 and 2. Ship them with the two-business test.
2. **F2.** The highest-consequence structural fix; do it while payment volume is small.
3. **F3.** Needs the VAT decision first, so ask that question now and do the work after F2.
4. **F5**, then the rest of F4. Both are mechanical and bring the code back to ADRs 0001 and 0002.
5. **F6** immediately before the Sage work starts.
6. **F1 step 3** (the automatic filter) once the test from step 1 is protecting you.
7. **F7** opportunistically.

## Deliberately not recommending

- **Splitting into services or separate databases.** ADR 0001's reasoning still holds, and the median commit touches one module.
- **Replacing the outbox with a broker.** It is correct for this volume; the problem is that it is underused.
- **Breaking up `app/scheduling/rules.py`** (1,291 lines). It is pure, tested, and had no commits in 12 months.
- **Untangling the `jobs` ↔ `quotes` import cycle.** They change together (67%) because they are one lifecycle; the lazy imports are a cheap price.
- **Routing reports through services.** Raw read-only SQL is an accepted trade-off; it only needs the tenancy test.
- **A real search engine or incremental indexing.** The 15-minute rebuild is fine at this size.

## Worth preserving

- Same-transaction outbox enqueue with `FOR UPDATE SKIP LOCKED` claiming (`app/core/outbox.py`).
- Audit entries written in the caller's transaction (`app/audit/service.py`).
- Integer pence and basis points throughout, with one rounding helper.
- Scheduling rules kept as plain objects with no database access.
- Thin routers in 14 of 15 modules.
- The single `outbound` recorder that keeps tests off the network.

## Noticed in passing

- Four files read `os.environ` instead of `settings`: `app/payments/provider.py:11`, `app/notifications/sms.py:12`, `app/attachments/storage.py:8` and `worker/outbox_worker.py:21`. Values in a local `.env` are silently ignored for these, and the worker defaults to a different database name.
- `pay_url` is built from the invoice number alone (`app/invoicing/service.py:270`), which is not unique across businesses.
- Accounting access and refresh tokens are stored in plain text.
- `Dockerfile` does not copy `migrations/` or `alembic.ini`, so the release step described in the README cannot run from this image.
- QuickBooks customers are matched by display name only (`app/integrations/export.py:157`), so two customers with the same name collide.
- `sequences.next_value` has nothing to lock on first use, so two simultaneous first jobs for a new business can collide.

## Not covered

- The running system, production data, CI and the deploy pipeline, and the cron host.
- The front end and the public payment page.
- Real provider API behaviour.
- The test suite was not executed.