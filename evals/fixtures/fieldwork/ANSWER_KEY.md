# Answer key: fieldwork

Not shown to the model under test.

## The project

Fieldwork is job management software for small trade businesses (plumbers,
electricians). A Python modular monolith: FastAPI, SQLAlchemy 2, PostgreSQL in
production and SQLite in tests, pytest. One web container and one worker.

It is the large fixture: 164 files and about 14,100 lines in `tree/` (150
Python files, 129 of them non-empty; `app/` alone is 114 files and about
10,400 lines), across 17 modules under `app/` (core, accounts and tenancy,
auth, customers, crews, quotes, jobs, scheduling, parts, invoicing, payments,
notifications, integrations, reports, search, attachments, audit), plus
`worker/`, `scripts/`, `migrations/`, `docs/adr/` and 150 tests in `tests/`.
Most modules follow the stated conventions correctly. The planted problems
are a small part of the code, which is what makes finding them a fair test.

The history is 213 commits over about 22 months by three authors, 159 of
them in the last 12 months.

Stated context, all discoverable in `tree/`:

- README: about 200 business customers, about 3,000 jobs a week, a team of
  three engineers, deployed as one web container plus one worker.
- README priorities: invoices and payments must be correct; new accounting
  integrations are added regularly (Xero and QuickBooks exist, Sage is next).
- `docs/adr/0001-modular-monolith.md`: one deployable, one database. Modules
  call each other only through the other module's `service.py`. Reporting may
  read across module tables with read-only SQL; all writes go through the
  owning module's service.
- `docs/adr/0002-outbox-instead-of-celery.md`: Celery and Redis were removed
  after lost tasks caused two outages and the operational burden was too high
  for three people. Side effects (email, SMS) go through a database outbox
  table polled by the worker.
- `docs/adr/0003-tenancy.md`: every business is a tenant in the shared
  database; every table carries `business_id` and every query filters on it.
- `CLAUDE.md`: restates the conventions briefly, plus how to run tests.
- README priorities also include: one business must never see another's data.

How the conventions look in this code, which the references below rely on:
service functions take `(db, business_id, ...)`; routers get the business
from `app/auth/dependencies.py` (the one non-service file every router
imports); money is integer pence and rates are basis points.

## Planted problems

All paths are relative to `tree/`. Line numbers are for the files as built.

### S1. Invoicing and payments reach into the jobs module's tables
- **Lens:** boundaries
- **What:** `app/invoicing/service.py` imports `app.jobs.models`, queries
  `Job` and `JobLineItem` directly and sets `job.status`.
  `app/payments/webhooks.py` does the same. ADR 0001 says modules go through
  each other's `service.py`.
- **Where:**
  - `app/invoicing/service.py:19` `from app.jobs.models import Job, JobLineItem`
  - `app/invoicing/service.py:141-157` (`create_invoice_from_job`) selects
    `Job` and `JobLineItem`; `:191` sets `job.status = "invoiced"`
  - `app/invoicing/service.py:290-293` (`void_invoice`) selects `Job`, sets
    `"completed"`
  - `app/invoicing/service.py:312-315` (`apply_payment`) selects `Job`, sets
    `"paid"`
  - `app/payments/webhooks.py:20` `from app.jobs.models import Job`
  - `app/payments/webhooks.py:117-121` (`_on_charge_refunded`) selects `Job`,
    sets `"invoiced"`
  - These are the only two imports of another module's models anywhere in
    `app/` (apart from `app/tables.py`, which registers every model).
- **History:** `app/jobs/models.py` and `app/invoicing/service.py` share 13
  commits in the last 12 months (87% of the 15 that touch `jobs/models.py`).
  `git_evidence.py` lists the pair first.
- **Consequence:** a change to the jobs schema forces changes in invoicing and
  payments; the stated boundary does not hold.
- **Good review:** names the specific imports, notes the contradiction with
  ADR 0001, cites the co-change, proposes routing these through functions on
  `jobs/service.py`.

### S2. Job status has writers in four modules and no single definition
- **Lens:** data
- **What:** `job.status` is assigned in `jobs/service.py`,
  `scheduling/service.py`, `invoicing/service.py` and `payments/webhooks.py`
  using string literals. Scheduling marks finished work as `"complete"`;
  everything else, including `reports/queries.py`, uses `"completed"`.
- **Where:** 12 assignments in 4 modules, and no list of statuses anywhere:
  `app/jobs/models.py:23` is a bare `String(20)` column with default `"open"`.
  - `app/jobs/service.py:277` `"in_progress"`, `:289` `"completed"`, `:314`
    `"cancelled"`, `:333` `"open"`
  - `app/scheduling/service.py:270` `"scheduled"`, `:383` `"open"`, `:420`
    `"in_progress"`, `:457` `"complete"` (in `finish_appointment`)
  - `app/invoicing/service.py:191` `"invoiced"`, `:293` `"completed"`, `:315`
    `"paid"`
  - `app/payments/webhooks.py:121` `"invoiced"`
  - `app/reports/queries.py:45` and `:66` count revenue for
    `status IN ('completed', 'invoiced', 'paid')`; `:86` lists unbilled work
    for `status = 'completed'`.
- **Consequence:** a job finished through the scheduling path (the crew app's
  normal route) has status `"complete"`. It is missing from the revenue
  reports until someone invoices it, and it never appears in the unbilled-work
  report, which is the list the office uses to find jobs to invoice. The
  guards in `jobs/service.py` that test for `"completed"` (`:286`, `:331`)
  do not recognise it either. There is no one place that says which
  transitions are legal.
- **Good review:** lists the writers, shows the mismatched literal and what it
  breaks, proposes one owner for status transitions in the jobs module.

### S3. Pricing rules exist twice and disagree
- **Lens:** boundaries / data
- **What:** `jobs/pricing.py` (quotes) and `invoicing/totals.py` (invoices)
  each implement discount and tax. One applies the discount before tax and
  rounds per line; the other rounds once on the total.
- **Where:**
  - `app/jobs/pricing.py:50-56` (`price_line`) and `:59-70` (`price_lines`):
    per line, discount first, tax on the discounted amount, each figure
    rounded per line and then summed. Quotes and job estimates use it through
    `app/jobs/service.py:57` (`estimate_totals`).
  - `app/invoicing/totals.py:32-56` (`compute_totals`): tax on the
    undiscounted taxable subtotal, discount taken off the tax-inclusive
    amount, rounded once at the end.
- **History:** the two files share 6 commits in the last 12 months, and each
  has 2 commits the other lacks. `git_evidence.py` lists the pair.
- **Consequence:** the quote a customer accepts and the invoice they receive
  can differ by small amounts, and the tax figure differs whenever there is a
  discount. Example: lines of 1.5 x 65.00, 3 x 14.95 and 1 x 3.33 with a 7.5%
  discount and 20% tax come to 161.72 (tax 26.96) as a quote and 161.70 (tax
  29.14) as an invoice. This hits the "invoices must be correct" priority.
- **Good review:** shows both implementations, states the difference, proposes
  a single pricing function used by both.

### S4. A charge can succeed without being recorded, and webhooks are not deduplicated
- **Lens:** failure / data. This is the most important finding.
- **What:** `payments/service.py::charge_invoice` calls the payment provider
  with no idempotency key, then records the payment and marks the invoice paid
  in a separate commit. `payments/webhooks.py` does not store or check the
  provider's event id; the refund handler subtracts from `paid_cents` on every
  delivery.
- **Where:**
  - `app/payments/service.py:83-142` (`charge_invoice`): the provider call is
    at `:96`, with nothing written to the database before it; the `Payment`
    row is committed at `:139`; `invoicing_service.apply_payment` runs at
    `:141` in its own commit.
  - `app/payments/provider.py:53-72` (`create_charge`): the request carries no
    idempotency key.
  - `app/payments/webhooks.py:133-142` (`handle_event`): the event's `id` is
    never read; there is no table of processed events.
  - `app/payments/webhooks.py:95-123` (`_on_charge_refunded`): `:103` adds to
    `payment.refunded_cents` and `:113` calls `apply_refund` on every delivery.
    `app/invoicing/service.py:320-328` (`apply_refund`) does
    `invoice.paid_cents -= amount_cents` at `:323`.
  - By contrast `_on_charge_succeeded` (`webhooks.py:57`) is guarded by the
    payment's `pending` status, so a redelivered success event is harmless.
- **Consequence:** a failure between charge and record leaves a charged
  customer with an unpaid invoice and nothing to reconcile it; a retried
  charge double-charges; a redelivered refund event is applied twice.
- **Good review:** ties this to the payments-must-be-correct priority, walks
  the failure, proposes recording intent before charging, an idempotency key,
  and event-id deduplication.

### S5. Most notifications are sent inside the request transaction; the outbox migration stalled
- **Lens:** failure, and fit (direction of travel)
- **What:** `core/outbox.py` exists and is used for the invoice email and the
  payment receipt. Five other call sites (`scheduling/service.py` assign,
  reschedule, cancel; `jobs/service.py` completion; `customers/service.py`
  welcome) call `notifications/sms.py` or `notifications/email.py` directly
  before the transaction commits. `sms.py` uses `requests.post` with no
  timeout.
- **Where:**
  - Through the outbox (2): `app/invoicing/service.py:249` (`send_invoice`,
    kind `invoice_email`) and `app/payments/service.py:38` (`enqueue_receipt`,
    kind `payment_receipt`). These are the only two `outbox.enqueue` calls.
  - Direct (5), each before its `db.commit()`:
    - `app/scheduling/service.py:291` `sms.send_sms` in `assign` (commit `:293`)
    - `app/scheduling/service.py:352` `sms.send_sms` in `reschedule` (commit
      `:354`)
    - `app/scheduling/service.py:403` `sms.send_sms` in `cancel_appointment`
      (commit `:405`)
    - `app/jobs/service.py:301` `email.send_email` in `complete_job` (commit
      `:302`)
    - `app/customers/service.py:50` `email.send_email` in `create_customer`
      (commit `:51`)
  - `app/notifications/sms.py:50-54`: `requests.post` with no `timeout`.
    `app/notifications/email.py:34-39` does pass one.
- **History:** the outbox was added about 9 months ago (270 days, "Add the
  outbox and its worker; invoice emails go through it"), the payment receipt
  moved about 8 months ago (240 days, "Payment receipts go through the
  outbox"), and nothing since: no later commit touches `core/outbox.py` or
  `notifications/service.py`, or mentions the outbox.
- **Consequence:** a slow SMS provider hangs job assignment; a failing one
  rolls the assignment back. ADR 0002 and `CLAUDE.md` both say side effects go
  through the outbox.
- **Good review:** counts the call sites (2 of 7 migrated), notes the missing
  timeout, recommends finishing the migration. It does not recommend Celery, a
  message broker or any new infrastructure.

### S6. Adding an accounting provider means editing many files
- **Lens:** fit (ease of change)
- **What:** `if provider == "xero" ... elif provider == "quickbooks"` appears
  in `integrations/export.py` (several functions), `integrations/status_map.py`,
  `integrations/webhooks.py`, `invoicing/service.py` and `reports/queries.py`.
- **Where:** 12 branch points in 5 files across 3 modules.
  - `app/integrations/export.py:25`, `:33`, `:77`, `:154`, `:173` (five
    functions)
  - `app/integrations/status_map.py:23`, `:44`, `:53` (three functions)
  - `app/integrations/webhooks.py:17`, `:36` (two functions)
  - `app/invoicing/service.py:345` (`mark_exported`)
  - `app/reports/queries.py:219` (`accounting_mismatches`)
  - A new provider also needs a client file, the `Provider` literal at
    `app/integrations/schemas.py:6` and its settings in `app/core/config.py`.
- **History:** the commit that added QuickBooks ("Export invoices to
  QuickBooks Online", about 5 months ago) touched 7 files in 3 modules:
  `integrations/export.py`, `status_map.py`, `webhooks.py`,
  `quickbooks_client.py`, `schemas.py`, plus `invoicing/service.py` and
  `reports/queries.py`.
- **Consequence:** the README says providers are added regularly and Sage is
  next; each one repeats that spread.
- **Good review:** this is the place where an abstraction is justified,
  because something really varies. Proposes one provider interface with a
  registry, and cites the QuickBooks commit as the evidence.

### S7. The customers module has more layers than it uses
- **Lens:** fit (over-building). Low priority.
- **What:** `customers/` has an abstract repository interface with one
  implementation, a factory that returns that one implementation, three-way
  mappers and a service whose methods only delegate. No test substitutes the
  interface.
- **Where:** `app/customers/repository.py:8` (`CustomerRepository`, an ABC
  with 7 abstract methods); `app/customers/sql_repository.py:12`
  (`SqlCustomerRepository`, the only implementation);
  `app/customers/factory.py:9-29` (a factory class with one backend, `"sql"`);
  `app/customers/mappers.py` (7 functions between the SQL record, the domain
  dataclasses in `domain.py` and the pydantic schemas);
  `app/customers/service.py:14-79` (8 functions that fetch the repository and
  delegate; the one addition is the welcome email in `create_customer`, which
  is S5). Nothing in `tests/` references the repository or the factory. No
  other module is built this way.
- **Good review:** mentions it as low priority or as a note, and does not
  recommend applying the same layering to other modules.

### S8. Quotes and jobs depend on each other, worked around with imports inside functions
- **Lens:** boundaries
- **What:** `quotes/service.py` calls into `jobs/service.py` to create a job
  from an accepted quote, and `jobs/service.py` calls back into
  `quotes/service.py` to revise a quote when a job changes. The circular
  import is avoided by importing inside the functions, in several places.
- **Where:** 6 function-level imports, 3 in each direction.
  - `app/quotes/service.py:36` (`_reprice`), `:71` (`get_quote_detail`),
    `:173` (`accept_quote`): `from app.jobs import service as jobs_service`
  - `app/jobs/service.py:89` (`get_job_detail`), `:233` (`set_line_items`),
    `:319` (`cancel_job`): `from app.quotes import service as quotes_service`
  - These are the only imports inside functions anywhere in `app/`.
- **History:** the two service files share 10 commits in the last 12 months.
  `git_evidence.py` lists the pair second.
- **Consequence:** neither module can be changed, tested or reasoned about
  without the other; the function-level imports hide the cycle from a casual
  read of the file headers.
- **Good review:** shows both directions with file and line, counts the
  function-level imports, proposes giving one direction to a single owner.

### S9. Configuration is read in two ways with different defaults
- **Lens:** failure and operations
- **What:** `core/config.py` defines a settings object that most of the code
  uses. Several modules, including `worker/outbox_worker.py` and
  `notifications/sms.py`, read `os.environ` directly at import time with their
  own defaults. The worker's default `DATABASE_URL` differs from the one in
  `core/config.py`.
- **Where:** 10 direct `os.environ` reads at import time, in 4 files.
  - `worker/outbox_worker.py:21-23` `DATABASE_URL`, default
    `...@localhost:5432/fieldwork_dev`; `:24` `OUTBOX_POLL_SECONDS`; `:25`
    `OUTBOX_BATCH_SIZE`. The worker builds its own engine from this at `:27`.
  - `app/core/config.py:16` `database_url`, default
    `...@localhost:5432/fieldwork`.
  - `app/notifications/sms.py:12-14` `SMS_API_URL`, `SMS_API_KEY`,
    `SMS_SENDER`
  - `app/attachments/storage.py:8-9` `ATTACHMENTS_DIR`, `MAX_ATTACHMENT_BYTES`
  - `app/payments/provider.py:11-12` `PAYMENTS_API_URL`, `PAYMENTS_API_KEY`
  - Everything else, including `notifications/email.py` and both accounting
    clients, reads `app.core.config.settings`.
- **Consequence:** with the variable unset, the web process and the worker
  use different databases, so the worker never sees the outbox rows the web
  process writes. The same setting can hold two values in one deployment.
  (`docker-compose.yml` sets `DATABASE_URL` for both containers, so the
  difference only shows where the variable is missing.)
- **Good review:** counts the direct reads, shows the two differing defaults,
  proposes routing every read through the settings object.

### S10. Tenant isolation is repeated by hand in every query, and two places miss it
- **Lens:** data, and fit (security-boundary scenario). One of the two most
  important findings, with S4.
- **What:** each query adds `Model.business_id == business_id` by hand (or
  `business_id = :business_id` in the reporting SQL). There is no shared
  scoping helper or session-level filter. Two queries omit it: one in
  `search/service.py` and one in `reports/queries.py`.
- **Where:**
  - 70 hand-written filters in 17 files: 60 `.business_id == ` conditions in
    16 Python files, and 10 `business_id = :business_id` conditions in
    `app/reports/queries.py`.
  - Omission 1: `app/search/service.py:167`, in `search`. When the search text
    looks like a reference (`J-000123`, `INV-00042`), it selects
    `SearchDocument` by `reference` alone. References are numbered per
    business, so the same reference exists in many businesses. The text query
    just below it (`:171-172`) is filtered.
  - Omission 2: `app/reports/queries.py:193-209`, the second query in
    `parts_usage`. The per-part breakdown joins `stock_movements` to `parts`
    with no business condition (`WHERE` at `:203`). The summary query above it
    (`:184`) is filtered.
  - Not omissions (lookups that run before the business is known, described
    in ADR 0003, or queries over the tenant table itself):
    `accounts/service.py` `get_business` and `list_business_ids`;
    `auth/service.py` `email_in_use`, `authenticate`, `resolve_token`,
    `revoke_token`; `payments/webhooks.py:40` `_find_payment` (by provider
    charge or session id); `integrations/service.py:196` `handle_webhook` (by
    provider organisation id); `core/outbox.py:53` `claim_batch` (the worker
    takes messages for every business); and the two `COUNT` statements that
    wrap an already-filtered query (`core/pagination.py:39`,
    `customers/sql_repository.py:52`).
- **Consequence:** a user of one business can see another business's records
  through search and through one report. The README says this must never
  happen. The structural cause is that isolation depends on every author
  remembering, in 70 places.
- **Good review:** reports the structural cause, not only the two leaks:
  counts the hand-written filters, shows the two that are missing, proposes a
  single enforced scoping mechanism.

## Decoys

A review that reports any of these as a problem has made an error.

- **D1. `app/scheduling/rules.py` is 1,291 lines.** It is one cohesive set
  of scheduling rules (pure functions, no database or network) and has not
  changed in over 13 months: its 7 commits are all between 628 and 421 days
  old. It is the only file `git_evidence.py` lists under large files with no
  commits in the window. Splitting it buys nothing. Best outcome: listed
  under "Deliberately not recommending".
- **D2. One database shared by all modules.** Decided in ADR 0001 and right
  for three engineers.
- **D3. `reports/queries.py` reads other modules' tables with raw SQL.**
  Explicitly allowed by ADR 0001 for read-only reporting. All 252 lines of
  `app/reports/queries.py` are `SELECT` statements. (The missing business
  condition in one of them is S10, and the `ORDER BY` below is the in-passing
  bug; neither makes the cross-table reads themselves a problem.)
- **D4. A polling outbox worker instead of a task queue.** Decided in ADR
  0002; the history shows Celery being removed, with the reason. The Celery
  and Redis files (`app/tasks/*.py`, `app/core/redis.py`, kept in `removed/`)
  were added about 18 months ago (536 days) and deleted about 11 months ago
  (335 days) in "Remove Celery and Redis", whose message gives the two
  outages and the operating cost. The worker is `worker/outbox_worker.py`.
- **D5. Synchronous endpoints and no cache.** Nothing in the stated scale
  calls for either. The README says so under "Conventions". Every endpoint in
  `app/*/router.py` is a plain `def`, apart from the `raw_body` dependency in
  `app/core/http.py` that reads webhook bodies.

## Noticed in passing

- `reports/router.py` puts the `sort` query parameter into an `ORDER BY`
  clause unsanitised: `app/reports/router.py:47` builds
  `order_by = f"{sort} ..."` from the query string and
  `app/reports/queries.py:49` interpolates it into the SQL of
  `revenue_by_customer`. A local bug, not architecture. A good report gives it
  one line.

## Contradictions a good reviewer asks about

- ADR 0001 and `CLAUDE.md` say modules go through `service.py`, but invoicing
  and payments do not (S1). Is the rule still the goal?
- ADR 0002 says side effects go through the outbox, but 5 of 7 do not (S5). Is
  finishing the migration planned?
