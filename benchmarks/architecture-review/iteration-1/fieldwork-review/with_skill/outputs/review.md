# Architecture review: Fieldwork (whole repo)

## Verdict

The overall shape is right for a three-person team: a modular monolith on one database, with a database outbox for side effects, and I would not restructure it. The problems are places where the code does not uphold your own top priorities. The most important are on the payment path, where a card charge that times out leaves no local record and a retry can charge the customer twice. Two queries also return other businesses' data today, and both are one-line fixes.

## Basis

**Drivers**, taken from the README in its order:
1. Invoices and payments must be correct.
2. One business must never see another's data.
3. Adding an accounting integration (Sage next, then FreeAgent) should be routine.

**Rules applied**: ADRs 0001–0003 and `CLAUDE.md`.

**Assumptions**, since nobody could answer:
- The README drivers are current and in that order.
- The outbox (ADR 0002) is still the target for every email and SMS, so the direct sends are an unfinished migration and not an accepted second pattern.
- An invoice should total by the same rule as the quote and job it came from. I have not assumed which rule is right.
- The repository/factory layer in `app/customers` is not the target shape, because no other module adopted it.
- `job.status = "complete"` in scheduling is a mistake and not a distinct status.
- Nothing outside the repo watches the outbox table or the worker, and there is no row-level security in production.

**Method**: four parallel reviewers, one per lens. I then reopened the cited code for every finding below myself, rather than using separate verifier agents. No tests were run. Git history was available (159 commits over 12 months).

I wrote the drivers, principles and open questions to `docs/architecture/principles.md`. It is not committed.

## Findings

```
F1 · A card charge that times out can be taken twice, and payments can
     drift from invoice balances                        confidence: high
Evidence        app/payments/service.py:95-102 calls the provider before any
                Payment row exists. A timeout becomes "try again shortly"
                (:118-119) and writes nothing. provider.py:60-71 sends no
                idempotency key. If the charge did succeed, its webhook finds
                no row and is acknowledged as "unknown_payment"
                (webhooks.py:59-60).
                The payment row commits (service.py:139) and the invoice
                balance is updated in a second transaction (:141). The same
                two-commit shape is in the manual payment, the manual refund
                and both webhook handlers. A crash between the two is not
                repaired, because redelivery returns "already_recorded"
                (webhooks.py:61-62).
                _on_charge_refunded (webhooks.py:95-115) has no duplicate
                guard: each delivery adds to refunded_cents and subtracts
                from the invoice again.
                apply_payment (invoicing/service.py:302-316) is an unlocked
                read-modify-write.
Why it matters  Driver 1. The provider accepts a charge but answers slowly;
                the office user sees a 502, retries, and the customer is
                charged twice with one record here. Or a refund event
                arrives twice and a paid invoice shows money owing.
Recommendation  Write a pending Payment and commit before calling the
                provider, pass its id as the idempotency key, and let the
                existing webhook path settle it. Give apply_payment and
                apply_refund a "caller commits" form so the payment and the
                balance commit together; the convention already exists at
                jobs/service.py:254. Store the provider refund id and skip
                repeats.
                First step: dedupe charge.refunded on the refund id. It is
                additive: one column and one migration.
Cost / risk     payments/service.py, webhooks.py, invoicing/service.py, one
                migration. Pending card payments become a visible state.
                Row locking cannot be tested on SQLite.
Not verified    Whether Paystream supports idempotency keys or redelivers
                events. Whether production balances have already drifted;
                comparing sum(payments) with invoices.paid_cents would tell
                you.
```

```
F2 · Two queries return other businesses' data, and nothing would catch a
     third                                              confidence: high
Evidence        app/search/service.py:167: the exact-reference match has no
                business_id filter. ADR 0003 says references repeat across
                businesses, so searching "INV-00012" returns every tenant's.
                app/reports/queries.py:195-212: the parts-usage per-part
                query has no business_id; the summary query above it does.
                The other unfiltered selects are ADR-allowed lookups or
                benign. tests/test_tenancy.py covers customers, jobs and
                invoices only; the search and report tests use one business.
Why it matters  Driver 2, broken today for any signed-in user. Review is
                the only gate on every new query.
Recommendation  First step: a two-business test over search and every
                report. It fails on exactly these two; add the two filters.
                Then extend the test to every read endpoint, so new ones
                are covered by default.
Cost / risk     Two one-line fixes plus tests. Parts-usage figures drop to
                each tenant's own.
Not verified    The filtered queries were checked by pattern, not each read
                in full. Joins in reports rely on writes validating
                ownership.
```

```
F3 · An invoice can show a different total and VAT from the quote the
     customer accepted                                  confidence: high
Evidence        app/jobs/pricing.py:50-70 (jobs and quotes): discount first,
                tax on the discounted amount, rounded per line.
                app/invoicing/totals.py:32-56: tax first, discount off the
                tax-inclusive amount, rounded once.
                create_invoice_from_job copies the job's lines and re-totals
                with the second rule (invoicing/service.py:174-189).
                Worked from the code: £100 with 10% discount and 20% tax
                gives tax £18 / discount £10 on the quote and tax £20 /
                discount £12 on the invoice. A reviewer running both
                functions found penny differences in totals (three lines of
                1 x 333p at 20%: 1200 vs 1199).
                The two files changed together in 6 commits, each applying
                one rule twice. No test compares a job with its invoice.
Why it matters  Driver 1. The invoice's tax figure is what is exported to
                the accounting package (integrations/export.py:143).
Recommendation  One totalling function for quotes, jobs and invoices.
                First step: a test that invoices a discounted job with
                fractional quantities and asserts the figures match. It
                fails today and forces the decision on which rule is right.
Cost / risk     New documents of the losing kind change. Sent invoices must
                not be re-totalled.
Not verified    Which rule is correct for VAT; that is a business decision.
                How many live invoices differ from their job.
```

```
F4 · Job status is written from four modules, and they already disagree
                                                        confidence: high
Evidence        8 of 12 writes to Job.status are outside app/jobs:
                invoicing/service.py:191, 293, 315; payments/webhooks.py:121;
                scheduling/service.py:270, 383, 420, 457.
                scheduling/service.py:457 sets "complete"; everything else
                uses "completed". The unbilled-work and revenue reports
                filter on 'completed' (reports/queries.py:45, 66, 86), so a
                job finished via its last visit drops out of them. That
                path also skips the job-completed email.
                A provider refund resets the job from paid to invoiced
                (webhooks.py:116-122); a manual refund does not.
                invoicing/service.py and jobs/models.py share 13 commits.
Why it matters  ADR 0001 rule and driver 1: finished work that is missing
                from the unbilled report may not get invoiced.
Recommendation  Jobs owns its transitions: flush-only functions such as
                mark_invoiced and mark_paid that other modules call.
                First step: route finish_appointment through the same code
                as complete_job, and fix rows already holding "complete".
Cost / risk     About 8 call sites. Manual refunds would start resetting
                the job status, which is user-visible.
Not verified    How many production jobs hold "complete".
```

```
F5 · Most messages bypass the outbox, and messages the outbox gives up on
     are invisible                                      confidence: high
Evidence        5 of 7 send sites call the clients directly, before the
                commit: scheduling/service.py:291, 352, 403 (every SMS),
                jobs/service.py:301, customers/service.py:50. Only invoice
                emails and receipts use the outbox.
                notifications/sms.py:50-54 passes no timeout to
                requests.post.
                After 6 attempts a message is marked failed
                (core/outbox.py:71-79). Nothing reads failed rows, and the
                invoice already shows "sent".
Why it matters  ADR 0002. With the SMS gateway down, the office cannot book,
                reschedule or cancel visits. If the gateway stalls, each
                request holds a database connection. A mail outage longer
                than the retry window silently drops invoice emails, which
                is the incident the ADR was written to prevent.
Recommendation  First step: add the SMS timeout, and a cron check that
                exits non-zero when failed rows exist or the oldest pending
                row is old. Then move the five sites to outbox.enqueue one
                at a time, starting with the welcome email.
Cost / risk     Eight new handlers. Tests that assert sends straight after
                the service call must drain the outbox first. Add the check
                before migrating, or loud 500s become quiet failed rows.
Not verified    How production reports cron failures.
```

```
F6 · Adding Sage means editing 12 provider branches in 5 files, two of
     them outside integrations                          confidence: high
Evidence        if/elif chains on the provider name: export.py (5),
                status_map.py (3), webhooks.py (2),
                invoicing/service.py:345-350 (the invoice URL), and
                reports/queries.py:219-224 (status labels). The first three
                counts are the reviewers'; I read the last two myself.
                Adding QuickBooks (249f24b) touched 7 files in 3 modules.
                Separately, export_invoice commits the export record and
                then sets invoices.external_id in a second commit
                (integrations/service.py:141-149). The "already exported"
                guard reads only external_id, so a failure between the two
                re-pushes the invoice.
Why it matters  Driver 3. A missed branch fails only when a Sage tenant
                hits that path; the invoicing one has no else and fails
                silently.
Recommendation  One module per provider with the same function set, looked
                up from a dict. No plugin framework.
                First step, before Sage starts: pull the two leaks into
                integrations. Pass the URL into mark_exported and the
                status labels into accounting_mismatches.
Cost / risk     Mechanical, but it touches every export path. Snapshot both
                providers' payloads first; the tests assert only a few
                fields.
Not verified    Whether Sage fits the contact/invoice/webhook shape.
                Whether Xero or QuickBooks reject duplicate invoice numbers.
                Nothing refreshes the stored OAuth tokens.
```

```
F7 · Customers carries five extra files for a storage choice that has
     never varied                                       confidence: medium
Evidence        domain.py, factory.py, mappers.py, repository.py and
                sql_repository.py exist only in app/customers. A reviewer
                counted one repository implementation, no test doubles and
                one factory backend since July 2025; I did not recount.
Why it matters  The README's "same shape" rule. Every customer field is
                named in five places.
Recommendation  Fold it back to the standard four files when the module is
                next touched. First step: delete factory.py and construct
                the repository directly.
Cost / risk     Low, and low urgency.
Not verified    Whether a non-SQL customer store was ever planned.
```

## Suggested order

1. **This week, small and live:**
   - the two tenant filters and their test (F2)
   - the `sort` injection listed under "Noticed in passing"
   - the `"complete"` status and its data fix (F4, first step)
   - the SMS timeout and the failed-outbox check (F5, first step)
   - refund dedupe (F1, first step)
2. **The rest of F1:** pending payment before the charge, one transaction for payment and balance. This is the largest risk to driver 1.
3. **F3:** get the VAT rule decided, then unify. The failing test can be written now; the decision needs someone who knows the tenants' accounting.
4. **F4 and the rest of F5:** both use the "caller commits" pattern that F1 introduces, so they are cheaper after it.
5. **F6:** before Sage work starts, not after.
6. **F7:** opportunistically.

## Deliberately not recommending

- **Splitting `app/scheduling/rules.py`** (1,291 lines): it is pure, tested and unchanged for a year.
- **Row-level security or an ORM tenant filter:** the two-business test is the proportionate guard at this size.
- **Breaking the jobs↔quotes import cycle:** they are one lifecycle and already share transactions correctly.
- **A message broker, more workers, caching or async endpoints:** the ADRs' reasoning still holds at this volume.
- **Interfaces for the payment provider or attachment storage:** there is one of each and no driver for a second.
- **Routing reports through services:** the read-only SQL exception is sound.

## Worth preserving

- The outbox design: enqueue in the caller's transaction, `FOR UPDATE SKIP LOCKED`, attempts persisted.
- `business_id` as the second argument everywhere, and 404 for another tenant's record.
- Integer pence with a single rounding helper in `app/core/money.py`.
- Invoice numbering under a row lock with a unique constraint.
- The service-only import rule, which holds in 45 of 50 cross-module imports; the median commit touches one module.
- The outbound recorder in `tests/conftest.py`, and export records that keep the provider's error message.
- All seven migrations have downgrades.

## Noticed in passing

- **SQL injection:** `app/reports/router.py:47` interpolates the `sort` query parameter into `ORDER BY` (`queries.py:49`). Fix this with item 1.
- **Empty webhook secrets:** these default to `""` (`app/core/config.py:37-43`) and nothing checks them at startup, so an unset secret means forged webhooks are accepted.
- **Settings bypass:** four files read `os.environ` instead of settings. As a result the worker run locally defaults to a different database (`fieldwork_dev`) from the web app (`worker/outbox_worker.py:21`).
- **Refund floor:** `apply_refund` has no guard against `paid_cents` going negative (`app/invoicing/service.py:320-328`).
- **Webhook amount:** the payment webhook overwrites `amount_cents` from the event without comparing it to what was requested (`app/payments/webhooks.py:68-69`).
- **Unverified, from reviewers:**
  - stock decrement and refund requests are check-then-write without locks
  - accounting tokens are stored in plain text
  - appointment reminders were removed with Celery and never replaced
  - `scripts/expire_quotes.py` stops at the first failing business

## Not covered

- **Deploy and rollback:** there is no CI or deployment configuration in the repo, so I could not review them.
- **Production:** environment variables, cron setup and data were not visible.
- **Provider behaviour:** Paystream, Xero and QuickBooks behaviour was not checked against their documentation.
- **Front end:** the crew app and any other client are outside this repo.