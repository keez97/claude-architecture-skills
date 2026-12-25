# Fieldwork architecture

How Fieldwork is built, written for an engineer who has not seen the code
before. It describes what the code does today, including the places where the
code and the written conventions disagree. It does not say what should change.

Every claim cites a file you can open. Where the repository does not show
something (production hosting, the cron setup, the front end), that is listed
under [Unknowns](#9-unknowns-and-inconsistencies) and not guessed at.

Read alongside: `README.md` (running it, conventions), `CLAUDE.md` (where
things go), `docs/adr/` (the three decisions that shaped the code).

Contents:

1. [Purpose](#1-purpose)
2. [Context: what Fieldwork talks to](#2-context-what-fieldwork-talks-to)
3. [What runs](#3-what-runs)
4. [Modules and their dependencies](#4-modules-and-their-dependencies)
5. [Data](#5-data)
6. [Key flows](#6-key-flows)
7. [Deployment and operations](#7-deployment-and-operations)
8. [Conventions, and where the code departs from them](#8-conventions-and-where-the-code-departs-from-them)
9. [Unknowns and inconsistencies](#9-unknowns-and-inconsistencies)
10. [Where to start reading](#10-where-to-start-reading)

---

## 1. Purpose

Fieldwork is job management for small trade businesses (plumbers, heating
engineers, electricians). A business quotes for work, books crew onto jobs,
tracks parts, raises invoices, takes payment, and pushes invoices to its
accounting package (`README.md`).

Each business is a tenant. Its staff sign in with one of three roles: `owner`,
`office` or `technician` (`app/auth/models.py`). The business's own customers
never sign in; they receive emails and texts, and pay through a page hosted by
the payment provider.

The README names three things that matter most, and they are a good guide to
which parts of the code deserve the most care: invoice and payment
correctness, tenant isolation, and adding accounting integrations.

## 2. Context: what Fieldwork talks to

```mermaid
flowchart LR
    staff["Business staff<br/>(owner, office, technician)"]
    client["API client / front end<br/>(not in this repository)"]
    fw["Fieldwork<br/>web + worker + PostgreSQL"]
    mail["Mail relay"]
    sms["SMS gateway"]
    pay["Paystream<br/>(card payments)"]
    xero["Xero"]
    qbo["QuickBooks Online"]
    cust["The business's customers"]

    staff --> client
    client -- "JSON over HTTP, bearer token" --> fw
    fw -- "send email (HTTP)" --> mail
    fw -- "send text (HTTP)" --> sms
    fw -- "charge, checkout session, refund" --> pay
    pay -- "signed webhook: charge succeeded / failed / refunded" --> fw
    fw -- "push contact + invoice, read invoice" --> xero
    fw -- "push customer + invoice, read invoice" --> qbo
    xero -- "signed webhook: invoice changed" --> fw
    qbo -- "signed webhook: invoice changed" --> fw
    mail -- "invoices, receipts, notices" --> cust
    sms -- "appointment texts" --> cust
    cust -- "pays on hosted page" --> pay
```

| External system | Used for | Client | Timeout | When the call fails |
|---|---|---|---|---|
| Mail relay | Email | `app/notifications/email.py` | 10 s (`email_timeout_seconds`) | Raises `EmailError`. From the worker: retried. From a request: see [8.2](#82-side-effects-go-through-the-outbox) |
| SMS gateway | Texts | `app/notifications/sms.py` | none set on the `requests.post` call | Raises `SmsError`; aborts the request that sent it |
| Paystream | Card charges, payment links, refunds | `app/payments/provider.py` | 15 s | `CardDeclined` becomes a 422 and a `failed` payment row; anything else becomes a 502 (`UpstreamError`) |
| Xero | Accounting export | `app/integrations/xero_client.py` | 20 s (`accounting_timeout_seconds`) | Recorded as a `failed` row in `accounting_exports`, then a 502 |
| QuickBooks Online | Accounting export | `app/integrations/quickbooks_client.py` | 20 s | Same as Xero |

No client retries a failed call itself. The only automatic retry in the system
is the outbox worker's.

## 3. What runs

```mermaid
flowchart TB
    subgraph image["One Docker image (Dockerfile)"]
        web["web<br/>uvicorn app.main:app, port 8000<br/>FastAPI, synchronous endpoints"]
        worker["worker<br/>python -m worker.outbox_worker<br/>polls every 5 s, batches of 20"]
        scripts["scheduled scripts<br/>scripts.reindex_search (every 15 min)<br/>scripts.expire_quotes (nightly)"]
    end
    db[("PostgreSQL 16<br/>one database, all tenants")]
    vol[("attachments volume<br/>/var/lib/fieldwork/attachments")]
    ext["Third-party APIs"]

    web -- "SQL (SQLAlchemy, pool 5 + 5 overflow)" --> db
    web -- "file read / write" --> vol
    web -- "HTTP during the request" --> ext
    worker -- "SELECT ... FOR UPDATE SKIP LOCKED on outbox_messages" --> db
    worker -- "email (HTTP)" --> ext
    scripts -- "SQL through module services" --> db
```

| Process | Entry point | What it does |
|---|---|---|
| **web** | `app/main.py` | The HTTP API. Mounts 15 routers under `/api`, plus `/healthz`. Interactive docs at `/api/docs` except when `ENVIRONMENT=production`. |
| **worker** | `worker/outbox_worker.py` | Delivers rows from `outbox_messages`. Stops cleanly on SIGTERM/SIGINT after the current batch. |
| **reindex script** | `scripts/reindex_search.py` | Rebuilds `search_documents` for every business. Exits 1 if any business failed. |
| **expire script** | `scripts/expire_quotes.py` | Marks `sent` quotes past `valid_until` as `expired`, for every business. |
| **seed script** | `scripts/seed_demo.py` | Creates a demo business for local use. |

There is no cache, no message broker and no second database. ADR 0002 records
that Celery and Redis were removed after two outages.

The web and worker containers are the same image with a different command
(`docker-compose.yml`). The scripts are in the image too; what triggers them
on a schedule is not in the repository.

## 4. Modules and their dependencies

Fieldwork is a modular monolith (ADR 0001): one deployable, one database, and
the code divided into one directory per module under `app/`. The intended
shape of a module is four files:

```
app/<module>/
  models.py     SQLAlchemy tables the module owns
  schemas.py    Pydantic request/response shapes
  service.py    behaviour, and the module's interface to other modules
  router.py     HTTP endpoints (thin)
```

### 4.1 What each module is

| Module | Responsible for | Worth knowing |
|---|---|---|
| `core` | Settings, DB session, outbox, sequences, money, errors, pagination, clock, logging, HMAC/password helpers | Owns two tables itself: `outbox_messages` (`core/outbox.py`) and `sequences` (`core/sequences.py`) |
| `accounts` | The `businesses` table (the tenant) and its settings: tax rate, invoice prefix, due days, hourly rate, region | `register_business` creates the business and its owner in one transaction |
| `auth` | Users, password hashing, bearer tokens, role checks | `auth/dependencies.py` is imported by every router; it is where a request gets its `business_id` |
| `customers` | The people and organisations a business works for | Built differently from every other module: see [8.5](#85-module-shape) |
| `crews` | Crew members, skills and certificates, time off | Read by `scheduling` |
| `quotes` | Priced offers; become a job on acceptance | Priced by calling `jobs.service.estimate_totals` |
| `jobs` | Jobs, line items, notes; estimate pricing (`jobs/pricing.py`) | The centre of the system. Four modules write its `status` |
| `scheduling` | Appointments; all the booking rules | `scheduling/rules.py` is 1,291 lines of pure functions with no database access; `service.py` loads data and calls it |
| `parts` | Parts catalogue, stock on hand, stock movements | Using a part on a job adds a job line through `jobs.service.add_line_item` |
| `invoicing` | Invoices, numbering, totals (`invoicing/totals.py`), plain-text rendering | Holds `paid_cents` and the accounting export fields on the invoice |
| `payments` | Card charges, payment links, manual payments, refunds, Paystream webhooks | |
| `notifications` | Email and SMS clients, message wording, outbox delivery handlers | No tables, no router |
| `integrations` | Accounting connections, export to Xero/QuickBooks, status sync, accounting webhooks | |
| `reports` | Read-only reporting | Raw SQL across other modules' tables, allowed by ADR 0001 |
| `search` | Search over customers, jobs, quotes, invoices | A derived copy, rebuilt by cron |
| `attachments` | Files attached to customers, jobs, quotes, invoices | Metadata in the database, bytes on the volume |
| `audit` | Who did what | `audit.service.record` adds a row to the caller's transaction and never commits |

### 4.2 Who depends on whom

Drawn from the actual `import` statements. Four modules are left out because
nearly everything uses them: `core`, `auth` (via `dependencies.py`), `audit`
(most services call `audit_service.record`) and `accounts` (services call
`accounts_service.get_business` for settings).

```mermaid
flowchart TB
    quotes
    jobs
    scheduling
    crews
    parts
    customers
    invoicing
    payments
    integrations
    notifications
    search
    attachments
    reports

    quotes -- "price lines, create job on accept" --> jobs
    jobs -- "revise / release the quote" --> quotes
    quotes -- "read customer" --> customers
    jobs -- "read customer" --> customers
    scheduling -- "read job, set job status" --> jobs
    scheduling -- "read crew, skills, time off" --> crews
    scheduling -- "read customer" --> customers
    parts -- "add a line to the job" --> jobs
    invoicing -- "imports Job models: read lines, set status" --> jobs
    invoicing -- "read customer" --> customers
    payments -- "read invoice, apply payment / refund" --> invoicing
    payments -- "imports Job model: set status on refund" --> jobs
    payments -- "read customer" --> customers
    integrations -- "read invoice, mark exported" --> invoicing
    integrations -- "read customer" --> customers
    search -- "list records to index" --> customers
    search --> jobs
    search --> quotes
    search --> invoicing
    attachments -- "check the owner exists" --> customers
    attachments --> jobs
    attachments --> quotes
    attachments --> invoicing
    reports -. "read-only SQL on any table" .-> jobs
    reports -. "read-only SQL" .-> invoicing
    reports -- "active connection" --> integrations
    jobs -- "sends email directly" --> notifications
    customers -- "sends email directly" --> notifications
    scheduling -- "sends SMS directly" --> notifications
```

Things this graph shows that the directory layout does not:

- **`jobs` and `quotes` depend on each other.** `quotes/service.py` calls
  `jobs_service` to price lines and to create the job; `jobs/service.py` calls
  `quotes_service` to revise the quote when a job is repriced and to release
  it when a job is cancelled. Both sides import the other inside the function
  body to avoid a circular import at load time. In the last year of history
  the two `service.py` files changed in the same commit 10 times.
- **`jobs` has the most dependents**: quotes, scheduling, parts, invoicing,
  payments, search, attachments and reports all reach it.
- **`invoicing` and `payments` import `app.jobs.models` directly**
  (`invoicing/service.py`, `payments/webhooks.py`) instead of going through
  `jobs/service.py`. `invoicing/service.py` and `jobs/models.py` changed
  together in 13 commits in the last year, the strongest cross-module pairing
  in the history.
- **`notifications` is reached two ways.** The worker calls
  `notifications.service.deliver`; three request-side modules import the
  `email` and `sms` clients and call them directly.
- **Nothing depends on** `search`, `attachments`, `reports`, `payments` or
  `integrations` from another module's service (the one exception:
  `reports/router.py` asks `integrations` for the active connection).

## 5. Data

### 5.1 Stores

| Store | Holds | Written by |
|---|---|---|
| PostgreSQL, one database | Everything below: 25 tables | web, worker, scripts |
| Attachments volume | File bytes, at `<business_id>/<uuid>/<safe filename>` | web only (`app/attachments/storage.py`) |

Xero and QuickBooks hold a copy of exported invoices and contacts; see
[5.5](#55-where-there-is-more-than-one-copy).

### 5.2 Tenancy

All businesses share one database and one set of tables (ADR 0003). Every
table except `businesses` has a `business_id` column, and child tables (line
items, skills, notes) carry it too. A router obtains `business_id` from the
signed-in user through `current_business_id` or `require_role(...)` in
`app/auth/dependencies.py`, and passes it as the second argument of every
service function. It never comes from the URL or the body. A record in another
business returns 404, the same as a record that does not exist.

There is no database-level enforcement (no row-level security, no per-tenant
schema); isolation is the `WHERE business_id = ...` in each query.
`tests/test_tenancy.py` checks customers, jobs and invoices.

Queries that run without a `business_id` filter, found by reading the code:

| Where | Why |
|---|---|
| `auth.service.authenticate`, `email_in_use` | Sign-in by email; emails are unique across all businesses |
| `auth.service.resolve_token` | Bearer token to user |
| `payments.webhooks._find_payment` | Paystream webhook, matched by the provider's charge or session id |
| `integrations.service.handle_webhook` | Accounting webhook, matched by the provider's organisation id |
| `accounts.service.get_business`, `list_business_ids` | Reading the tenant row itself; scripts iterating all tenants |
| `core.outbox.claim_batch` | The worker delivers for every business |
| `search.service.search`, exact-reference branch (`app/search/service.py:166-168`) | **Not on ADR 0003's list.** See [9.2](#92-where-documents-and-code-disagree) |

### 5.3 Main entities

A simplified view: the main records and how they point at each other.
`business_id` is on every table and is left out. Column lists are partial.

```mermaid
erDiagram
    BUSINESSES ||--o{ USERS : "employs"
    BUSINESSES ||--o{ CUSTOMERS : "works for"
    CUSTOMERS ||--o{ QUOTES : "is offered"
    CUSTOMERS ||--o{ JOBS : "has work done"
    CUSTOMERS ||--o{ INVOICES : "is billed"
    QUOTES |o--o| JOBS : "accepted quote becomes"
    JOBS ||--o{ JOB_LINE_ITEMS : "priced by"
    JOBS ||--o{ APPOINTMENTS : "visited in"
    CREW_MEMBERS ||--o{ APPOINTMENTS : "attends"
    CREW_MEMBERS ||--o{ CREW_SKILLS : "holds"
    JOBS |o--o{ INVOICES : "billed by"
    INVOICES ||--o{ INVOICE_LINES : "made of"
    INVOICES ||--o{ PAYMENTS : "paid by"
    PARTS ||--o{ STOCK_MOVEMENTS : "moves"
    JOBS |o--o{ STOCK_MOVEMENTS : "uses"
    ACCOUNTING_CONNECTIONS ||--o{ ACCOUNTING_EXPORTS : "attempts"

    JOBS {
        string reference "J-000123, per business"
        string status
        int quote_id "plain integer, no FK"
        int total_cents "from jobs/pricing.py"
    }
    QUOTES {
        string reference "Q-000045"
        string status
        int version
        int job_id "plain integer, no FK"
    }
    INVOICES {
        string number "INV-00042, unique per business"
        string status
        int total_cents "from invoicing/totals.py"
        int paid_cents
        string external_id "id in Xero / QuickBooks"
        string external_status
    }
    PAYMENTS {
        string method "card, link, cash, cheque, bank_transfer"
        string status
        string provider_charge_id
        string provider_session_id
        int refund_requested_cents
        int refunded_cents
    }
    APPOINTMENTS {
        datetime starts_at
        string status "booked, in_progress, finished, cancelled"
        int travel_minutes
    }
```

Not drawn: `auth_tokens`, `crew_time_off`, `quote_lines`, `job_notes`,
`attachments` (points at its owner by `owner_kind` + `owner_id`),
`audit_entries`, `search_documents`, `outbox_messages`, `sequences`.

The schema is built by seven Alembic revisions in `migrations/versions/`.
`app/tables.py` imports every module's models so that migrations, scripts and
tests see the whole schema; a new `models.py` must be added there.

### 5.4 Who writes what

ADR 0001 says a module's tables are written only by that module's service.
For most tables that holds. The table where it does not is `jobs`:

| Writer | What it sets on `jobs` | How |
|---|---|---|
| `jobs/service.py` | everything; statuses `open`, `in_progress`, `completed`, `cancelled` | owner |
| `scheduling/service.py` | `status` (`scheduled`, `open`, `in_progress`, `complete`), `scheduled_start`, `started_at`, `completed_at` | fetches the ORM object with `jobs_service.get_job`, then assigns fields on it |
| `invoicing/service.py` | `status` (`invoiced`, `completed` on void, `paid`) | imports `Job` and `JobLineItem` and queries them |
| `payments/webhooks.py` | `status` (`paid` back to `invoiced` after a refund) | imports `Job` and queries it |

So a job's lifecycle is spread over four files:

```mermaid
stateDiagram-v2
    [*] --> open: jobs.create_job / quotes.accept_quote
    open --> scheduled: scheduling.assign
    scheduled --> open: scheduling.cancel_appointment (no visits left)
    open --> in_progress: jobs.start_job
    scheduled --> in_progress: jobs.start_job / scheduling.start_appointment
    in_progress --> completed: jobs.complete_job
    in_progress --> complete: scheduling.finish_appointment (last visit)
    completed --> invoiced: invoicing.create_invoice_from_job
    invoiced --> completed: invoicing.void_invoice
    invoiced --> paid: invoicing.apply_payment (invoice fully paid)
    paid --> invoiced: payments webhook charge.refunded
    open --> cancelled: jobs.cancel_job
    completed --> open: jobs.reopen_job
    cancelled --> open: jobs.reopen_job
```

Note the two spellings. `jobs.complete_job` writes `completed`;
`scheduling.finish_appointment` writes `complete`
(`app/scheduling/service.py:457`). See [9.2](#92-where-documents-and-code-disagree).

Other tables written from outside their module follow the rule: `invoices` is
changed by `payments` and `integrations` only through `invoicing_service`
functions (`apply_payment`, `apply_refund`, `mark_exported`,
`set_external_status`), and `quotes` by `jobs` only through `quotes_service`
(`revise_from_job`, `release_job`).

### 5.5 Where there is more than one copy

| Fact | Authoritative copy | Other copies | How they are kept in step |
|---|---|---|---|
| How much has been paid on an invoice | Rows in `payments` | `invoices.paid_cents`, `invoices.status` | `invoicing_service.apply_payment` / `apply_refund`, called by `payments` **after** it has committed the payment row, in a second transaction |
| Whether a job is paid | The invoice | `jobs.status` | Set by `invoicing.apply_payment`; unset by `payments/webhooks.py` |
| Line items | Each of quote, job, invoice has its own lines table | Copied quote to job on acceptance, job to invoice on invoicing | Quote lines are overwritten from the job when the job is repriced (`quotes.revise_from_job`). Invoice lines are a snapshot; the job cannot be edited once invoiced |
| Totals | Stored on each quote, job and invoice | — | Recomputed when lines change. Quotes and jobs use `jobs/pricing.py`; invoices use `invoicing/totals.py`. See [5.6](#56-money) |
| Tax rate, discount | `businesses.tax_rate_bp` at creation time | Copied onto each quote, job and invoice | Not updated afterwards |
| Searchable text | The owning modules' tables | `search_documents` | Full rebuild per business by `scripts/reindex_search.py` (README: every 15 minutes) or `POST /api/search/reindex`. Nothing updates it when a record changes, so results lag behind writes |
| Invoice in the accounting package | Fieldwork's `invoices` row | The record in Xero / QuickBooks; its id and status stored back in `invoices.external_*` | Pushed once on export. Afterwards only the remote **status label** is read back (webhook or `POST /api/accounting/invoices/{id}/sync`); Fieldwork never changes its own invoice status from the remote one. `GET /api/reports/accounting` lists disagreements |
| Site address / postcode | `customers` | Copied onto quote, job, appointment at creation | Not updated afterwards |

### 5.6 Money

- Amounts are integer minor units (pence); rates are basis points
  (`app/core/money.py`). Rounding is half-up.
- Line quantities are `Float` columns; arithmetic converts them to `Decimal`
  through `str()` first (`money.to_decimal`).
- **Two different calculations produce totals.**
  `jobs/pricing.py` (quotes and jobs) works line by line: discount each line,
  round, tax the discounted amount, round, then sum.
  `invoicing/totals.py` (invoices) works on the whole document: sum at full
  precision, tax the taxable lines, take the discount off the amount
  including tax, round once.
  The order of discount and tax differs, as well as the rounding, so an
  invoice raised from a job is not guaranteed to total the same as the job.
  The two files changed together in 6 commits in the last year.
- Invoice numbers come from a per-business row in `sequences`, locked with
  `SELECT ... FOR UPDATE` (`core/sequences.py`), so they run without gaps
  (`invoicing/numbering.py`). Job (`J-`) and quote (`Q-`) references use the
  same mechanism.

### 5.7 Time

`app/core/clock.py` states that all timestamps are stored as naive UTC.
`app/scheduling/rules.py` states that its times are naive datetimes in the
business's local time. `businesses.timezone` exists and is set at
registration, but no code converts between zones.

## 6. Key flows

Every request follows the same outline, so it is shown once here:

1. `router.py` function runs with `db` from `get_db` (one SQLAlchemy session
   per request, `app/core/db.py`) and the user from
   `auth/dependencies.py`, which hashes the bearer token (SHA-256), looks it
   up in `auth_tokens`, and rejects it if revoked or expired (72 h lifetime).
2. The router calls one function in its module's `service.py`, passing `db`
   and `business_id`.
3. The service does the work and **commits itself**. Helpers whose docstring
   says "the caller commits" only flush.
4. Errors are raised as the exceptions in `app/core/errors.py` and turned into
   `{"error": {"code", "message", "details"}}` JSON by one handler.

### 6.1 Quote to job to invoice

The path every piece of work takes. No external calls until the invoice is
sent.

1. `POST /api/quotes` → `quotes.service.create_quote`. Takes a reference from
   `sequences`, copies the business's tax rate, prices the lines through
   `jobs_service.estimate_totals`.
2. `POST /api/quotes/{id}/send` → `mark_sent`. Sets `valid_until`. This
   changes status only; **no email is sent** for a quote.
3. `POST /api/quotes/{id}/accept` → `accept_quote`. Calls
   `jobs_service.create_job_from_quote` (flushes, does not commit), stores the
   job id on the quote, commits both together.
4. `POST /api/scheduling/appointments` → `scheduling.service.assign`. Builds a
   `CrewProfile`, `JobRequirement` and the crew member's diary for the
   surrounding three days, runs `rules.check_assignment`. Blocking violations
   become a 422 with the list of problems; non-blocking ones are returned as
   warnings. On success it inserts the appointment, sets the job to
   `scheduled`, texts the crew member and the customer, then commits.
5. `POST /api/scheduling/appointments/{id}/finish` or
   `POST /api/jobs/{id}/complete` marks the work done.
6. `POST /api/invoices/from-job/{job_id}` →
   `invoicing.service.create_invoice_from_job`. Requires `completed_at` to be
   set and the job not already invoiced or cancelled. Copies the job's lines,
   discount and tax rate into a `draft` invoice, takes the next invoice
   number, totals it with `invoicing/totals.py`, sets the job to `invoiced`,
   commits once.

### 6.2 Sending an invoice (the outbox)

The model for how a side effect is supposed to work (ADR 0002).

```mermaid
sequenceDiagram
    actor Staff
    participant Web as web (invoicing)
    participant DB as PostgreSQL
    participant Worker as worker
    participant Mail as Mail relay

    Staff->>Web: POST /api/invoices/{id}/send
    Web->>DB: invoice.status = sent, sent_at
    Web->>DB: INSERT outbox_messages (kind invoice_email, payload)
    Web->>DB: INSERT audit_entries (invoice.sent)
    Web->>DB: COMMIT (all three together)
    Web-->>Staff: 200 invoice

    loop every 5 s
        Worker->>DB: SELECT pending, due FOR UPDATE SKIP LOCKED LIMIT 20
        Worker->>Mail: POST email
        alt delivered
            Worker->>DB: status = sent, sent_at
        else relay error or timeout
            Worker->>DB: attempts += 1, available_at = now + 30 s x 2^(attempts-1)
        end
        Worker->>DB: COMMIT (whole batch)
    end
```

1. `invoicing/router.py` `send_invoice` → `invoicing/service.py`
   `send_invoice`. Refuses a void invoice, a zero total, or a customer with no
   email.
2. The payload written by `outbox.enqueue` (`app/core/outbox.py`) contains
   everything needed to send: recipient, names, amount, the rendered plain-text
   invoice (`invoicing/render.py`) and the pay URL. The worker does not read
   the invoice again, so the email shows the invoice as it was when sent.
3. `worker/outbox_worker.py` `process_batch` claims up to 20 due rows and, for
   each, calls `notifications.service.deliver(kind, payload)`, which looks the
   kind up in `HANDLERS`. Two kinds exist: `invoice_email` and
   `payment_receipt`.

Failure behaviour:

- Any exception from delivery is caught, recorded in `last_error`, and the
  message is rescheduled with exponential backoff from 30 s. After 6 attempts
  (`outbox_max_attempts`) the row becomes `failed` and is not tried again.
  Nothing in the repository re-queues or reports `failed` rows; the failure is
  a `WARNING` log line per attempt.
- A kind with no handler raises `UnknownMessageKind`, which goes down the same
  retry path. This is what an old worker does with a new message kind during
  a deploy.
- The batch is committed once at the end. If the worker dies part-way through
  a batch, messages already handed to the relay are still `pending` and are
  sent again on restart. Delivery is at-least-once.
- Rows are locked for the whole batch, so a second worker skips them
  (`SKIP LOCKED`); ADR 0002 says running two is safe.

### 6.3 Taking a card payment

The flow the README ranks first for correctness. Two entry points lead to the
same bookkeeping: a card charged by staff, and a payment link the customer
completes on Paystream's hosted page.

```mermaid
sequenceDiagram
    actor Staff
    participant Pay as web (payments)
    participant Inv as web (invoicing)
    participant DB as PostgreSQL
    participant PS as Paystream

    Staff->>Pay: POST /api/invoices/{id}/charge (card token)
    Pay->>Inv: get_invoice
    Pay->>PS: POST /charges (15 s timeout)
    alt card declined (402)
        Pay->>DB: INSERT payment status failed, COMMIT
        Pay-->>Staff: 422
    else unreachable or other error
        Pay-->>Staff: 502, nothing written
    else charged
        Pay->>DB: INSERT payment succeeded, outbox payment_receipt, audit
        Pay->>DB: COMMIT (1)
        Pay->>Inv: apply_payment
        Inv->>DB: paid_cents += amount, invoice status, job status
        Inv->>DB: COMMIT (2)
        Pay-->>Staff: 201 payment
    end
```

Direct charge (`payments/service.py` `charge_invoice`):

1. `_payable_amount` requires the invoice to be `sent` or `partially_paid`
   and the amount to be no more than the balance.
2. `provider.create_charge` is called **before** anything is written. The
   request to Paystream carries the invoice and business ids as metadata and
   no idempotency key.
3. On success, the payment row, the receipt outbox message and the audit
   entry are committed together. Then `invoicing_service.apply_payment`
   updates `paid_cents`, recomputes the invoice status with
   `totals.status_for`, sets the job to `paid` if the invoice is now paid, and
   commits separately.

Payment link (`create_payment_link` then `payments/webhooks.py`):

1. `POST /api/invoices/{id}/payment-link` creates a checkout session at
   Paystream and stores a `pending` payment with `provider_session_id`.
2. When the customer pays, Paystream calls `POST /api/webhooks/payments`. The
   router verifies `Paystream-Signature: t=<unix>,v1=<hmac>` over
   `"<t>." + body` with `PAYMENTS_WEBHOOK_SECRET`, and rejects timestamps more
   than 300 s old.
3. `charge.succeeded` → `_on_charge_succeeded`: finds the payment by charge id,
   then session id; marks it `succeeded`; takes the amount from the event;
   queues the receipt; commits; then calls `apply_payment` as above.

Refunds (`request_refund`): a manual payment is refunded immediately. A card
payment is requested from Paystream and only `refund_requested_cents` is
changed; `refunded_cents`, the invoice and the job are updated when the
`charge.refunded` webhook arrives.

Failure behaviour:

- **Two commits.** The payment row is committed before the invoice is updated.
  If the process stops or `apply_payment` raises between them, the payment is
  `succeeded` and the receipt is queued, but `invoices.paid_cents` and the
  job status are unchanged. Nothing in the repository reconciles the two.
  The same shape applies to the webhook path and to refunds.
- **Charge succeeded, write failed.** If Paystream takes the money and the
  first commit fails, there is no local record of the charge.
- **Webhook redelivery.** `charge.succeeded` and `charge.failed` are ignored
  unless the payment is still `pending`, so a repeat is harmless.
  `charge.refunded` has no such check: it adds the refund amount each time it
  is handled.
- **Unknown events** return 200 with `"result": "ignored"`; an unmatched
  payment returns 200 with `"unknown_payment"`.

### 6.4 Exporting an invoice to accounting

```mermaid
sequenceDiagram
    actor Staff
    participant Int as web (integrations)
    participant Inv as web (invoicing)
    participant DB as PostgreSQL
    participant Acc as Xero or QuickBooks

    Staff->>Int: POST /api/accounting/exports/invoices/{id}
    Int->>DB: active accounting_connections row
    Int->>Inv: get_invoice (must not be draft, not already exported)
    Int->>Acc: upsert / find-or-create contact
    Int->>Acc: create invoice
    alt provider error
        Int->>DB: INSERT accounting_exports status failed, COMMIT
        Int-->>Staff: 502
    else created
        Int->>DB: INSERT accounting_exports exported, audit, COMMIT (1)
        Int->>Inv: mark_exported
        Inv->>DB: invoices.external_id / provider / url / status, COMMIT (2)
        Int-->>Staff: 201 export record
    end
    Acc-->>Int: later, webhook saying the invoice changed
    Int->>Acc: GET invoice
    Int->>Inv: set_external_status
```

1. `integrations/service.py` `export_invoice` runs entirely inside the
   request; nothing here goes through the outbox. `export_pending`
   (`POST /api/accounting/exports`) loops over up to 100 unexported invoices
   calling it one at a time, in the same request.
2. `integrations/export.py` builds the provider-specific payloads and calls
   the client. Money is converted from pence to a float number of pounds
   (`_pounds`) at this boundary.
3. A business has one active connection at a time; `connect` deactivates the
   previous one. The connection row stores the provider's access token and
   refresh token as supplied by the caller of
   `POST /api/accounting/connections`. No code refreshes the access token or
   reads `token_expires_at`; how a token is obtained is outside this
   repository.
4. Incoming webhooks (`POST /api/webhooks/accounting/{provider}`) are verified
   with a base64 HMAC-SHA256 of the body (`integrations/webhooks.py`), reduced
   to (organisation id, remote invoice id) pairs, and each invoice is re-read
   from the provider. Only `external_status` is updated.

Failure behaviour: as with payments, the export record and the invoice's
`external_id` are written in two commits. If the second does not happen, the
invoice exists remotely, the export row says `exported`, and the invoice still
looks unexported, so `export_pending` would push it again.

**Adding a provider** (Sage is next per the README). Provider differences are
handled by `if provider == "xero" ... elif provider == "quickbooks"` branches,
not by a shared interface. A new provider touches:

| File | What branches on provider |
|---|---|
| `app/integrations/<name>_client.py` | new client class |
| `app/integrations/export.py` | `_client`, `build_contact_payload`, `build_invoice_payload`, `push_contact`, `push_invoice`, and the exception tuple in three `except` clauses |
| `app/integrations/status_map.py` | `to_local_status`, `to_remote_status`, `describe_remote` |
| `app/integrations/webhooks.py` | `verify`, `invoice_events` |
| `app/integrations/schemas.py` | the `Provider` type accepted by `connect` |
| `app/invoicing/service.py` | `mark_exported` builds the link to the invoice in the provider's UI |
| `app/reports/queries.py` | `accounting_mismatches` lists each provider's settled / unsettled statuses |
| `app/core/config.py`, `.env.example` | API URL and webhook secret |

## 7. Deployment and operations

**Build.** One `Dockerfile` (Python 3.12-slim), installing `requirements.txt`
and copying `app/`, `worker/` and `scripts/`. It runs as a non-root
`fieldwork` user. The image does **not** contain `migrations/` or
`alembic.ini`.

**Run.** `docker-compose.yml` defines `db` (postgres:16), `web` and `worker`.
`web` mounts the `attachments` volume; `worker` does not.

**Configuration.** Environment variables, listed in `.env.example`. They are
read in two different ways, which matters when running locally:

| Read through | Variables | Reads the `.env` file? |
|---|---|---|
| `app.core.config.settings` (pydantic-settings) | database URL for web and scripts, email, webhook secrets, Xero/QuickBooks URLs, outbox retry settings, token lifetime, defaults for new businesses | Yes |
| `os.environ` at import time | `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER` (`notifications/sms.py`); `PAYMENTS_API_URL`, `PAYMENTS_API_KEY` (`payments/provider.py`); `ATTACHMENTS_DIR`, `MAX_ATTACHMENT_BYTES` (`attachments/storage.py`); `DATABASE_URL`, `OUTBOX_POLL_SECONDS`, `OUTBOX_BATCH_SIZE` (`worker/outbox_worker.py`) | No; only real environment variables |

Under Docker Compose both work, because `env_file: .env` puts the values in
the container's environment. Run directly on your machine as the README
describes, the second group falls back to code defaults unless you export
them. In particular the worker's default database is `fieldwork_dev` while the
web app's default is `fieldwork`, and attachments default to
`/var/lib/fieldwork/attachments` rather than `./var/attachments`.

**Schema changes.** Alembic revisions in `migrations/versions/`;
`migrations/env.py` takes the database URL from `settings`. The README says
production migrations run as a release step before the new containers start.

**Observability.** Plain-text logs to stdout (`app/core/logging.py`), one
format for web and worker. `/healthz` returns a constant and does not check
the database. There are no metrics, tracing or error-reporting integrations
in the code. The `audit_entries` table and `GET /api/audit` are the record of
who changed what; `accounting_exports` is the record of export attempts;
`outbox_messages.status` and `last_error` are the record of deliveries.

**Tests.** `pytest` runs 19 test files against in-memory SQLite, with every
outbound HTTP call replaced by the `outbound` recorder in `tests/conftest.py`.
Tests therefore do not exercise PostgreSQL-specific behaviour such as
`FOR UPDATE SKIP LOCKED`. `ruff check .` lints.

## 8. Conventions, and where the code departs from them

The rules below are from `README.md`, `CLAUDE.md` and the ADRs. Each is
followed by what the code actually does, because a newcomer copying a nearby
example may be copying an exception.

### 8.1 Modules call each other only through `service.py`

Mostly followed. Exceptions:

- `invoicing/service.py` imports `Job` and `JobLineItem` from
  `app.jobs.models`, reads job lines and writes `job.status`.
- `payments/webhooks.py` imports `Job` from `app.jobs.models` and writes
  `job.status`.
- `scheduling/service.py` goes through `jobs_service.get_job` but then assigns
  to the returned object's fields.
- Three modules import `app.notifications.email` / `sms` / `templates`
  directly rather than a `service.py` (see 8.2).
- `reports/queries.py` reads every table with SQL. This exception is written
  into ADR 0001.

### 8.2 Side effects go through the outbox

"Request code does not call the email or SMS clients" (ADR 0002). Two kinds of
message follow this; five do not.

| Message | Sent from | Through the outbox? |
|---|---|---|
| Invoice email | `invoicing/service.py` `send_invoice` | Yes |
| Payment receipt | `payments/service.py` `enqueue_receipt` | Yes |
| Welcome email to a new customer | `customers/service.py:50` | No, sent in the request |
| Job completed email | `jobs/service.py:301` | No, sent in the request |
| Booking texts (crew and customer) | `scheduling/service.py:291` | No, sent in the request |
| Reschedule texts | `scheduling/service.py:352` | No, sent in the request |
| Cancellation texts | `scheduling/service.py:403` | No, sent in the request |

What that means in practice for the direct sends: the message goes out
**before** `db.commit()`. If the relay or gateway returns an error, the
`EmailError` / `SmsError` is not an `AppError`, so the request fails with a
500 and the change (new customer, completed job, booking) is not saved. If the
send succeeds and the commit then fails, the message has gone out for a change
that did not happen. The SMS call has no timeout. Every SMS in the system is
sent this way; `notifications/service.py` has no SMS handler.

### 8.3 Every query filters on `business_id`

Followed, with the pre-authentication lookups ADR 0003 lists, plus the search
exact-match branch described in [9.2](#92-where-documents-and-code-disagree).

### 8.4 Settings come from `app.core.config.settings`

Followed for about half of the configuration; see the table in
[section 7](#7-deployment-and-operations).

### 8.5 Module shape

Most modules have the `models / schemas / service / router` shape, some
with extra files for pure logic (`pricing.py`, `rules.py`, `totals.py`,
`numbering.py`, `render.py`). `core` and `notifications` have no router or
models file, and `reports` has `queries.py` in place of models. `customers`
is the one built on a different pattern: it has a
domain dataclass (`domain.py`), an abstract repository (`repository.py`), one
SQL implementation (`sql_repository.py`), a factory that selects it by name
(`factory.py`) and mappers between record, domain object and schema
(`mappers.py`). Other modules receive a `Customer` dataclass from
`customers_service`, not an ORM row.

Audit coverage is not uniform: `customers/service.py` and `crews/service.py`
make no `audit_service.record` calls, so changes to customers and crew are not
in the audit trail.

### 8.6 Transactions

"Service functions commit." Helpers used inside another module's transaction
say "the caller commits" and only flush: `outbox.enqueue`, `audit.record`,
`sequences.next_value`, `jobs.add_line_item`, `jobs.create_job_from_quote`,
`quotes.revise_from_job`, `quotes.release_job`.

Because committing services call other committing services, some operations
span two transactions: payment then invoice ([6.3](#63-taking-a-card-payment)),
export record then invoice ([6.4](#64-exporting-an-invoice-to-accounting)).

### 8.7 Routers hold no logic

Followed, with small exceptions in `reports/router.py`, which calls
`queries.py` directly for some endpoints and builds the `ORDER BY` text.

### 8.8 Where a new thing goes

| Adding | Put it |
|---|---|
| An endpoint | Shape in `schemas.py`, behaviour in `service.py`, thin function in `router.py`. Take `business_id` from `current_business_id` or `require_role(...)` |
| A table | `models.py` of the owning module, with `business_id`; import in `app/tables.py`; Alembic revision |
| A message to a customer | Wording in `notifications/templates.py`; handler in `notifications/service.py` `HANDLERS`; `outbox.enqueue` in the same transaction as the change. Follow `invoicing.send_invoice`, not the direct sends |
| A report | SQL in `reports/queries.py` filtered by `:business_id`; shaping in `reports/service.py` |
| A setting | `Settings` in `core/config.py` and `.env.example` |
| Something another module needs from yours | A function in your `service.py` taking `(db, business_id, ...)` |
| A test | Builders in `tests/helpers.py`; `outbound.respond(...)` to script a third-party reply |

## 9. Unknowns and inconsistencies

### 9.1 What the repository does not show

- **Production hosting.** The README says one web container, one worker
  container, one PostgreSQL database and a mounted volume. Where they run,
  what sits in front of the web container (TLS, load balancer), and how
  secrets are supplied are not in the repository.
- **CI/CD.** There is no pipeline definition. How images are built and
  released is not recorded.
- **How migrations run in production.** The README says "as a release step",
  but the image contains neither `migrations/` nor `alembic.ini`.
- **The scheduler.** The README says the reindex runs every 15 minutes and
  quote expiry nightly "from cron". No crontab or scheduler configuration is
  in the repository.
- **The front end and the payment page.** `PUBLIC_BASE_URL` paths such as
  `/pay/{invoice number}` are put in emails and given to Paystream as return
  URLs. Nothing in this repository serves them.
- **OAuth with Xero and QuickBooks.** Tokens arrive already issued at
  `POST /api/accounting/connections`.
- **Backups, monitoring and alerting.**
- **Real volumes.** The README's figures (about 200 businesses, about 3,000
  jobs a week) are the only ones available.
- **Test results for this document.** The test suite could not be run while
  writing this (dependencies were not installed in the environment), so
  statements here come from reading the code, not from observing it run.

### 9.2 Where documents and code disagree

| Document says | Code does |
|---|---|
| ADR 0003: every query filters on `business_id`, except sign-in, token lookup and webhook matching | `search.service.search` (`app/search/service.py:166-168`): when the search text looks like a reference (letters, a hyphen, three or more digits, e.g. `INV-00042`), the exact-match query selects from `search_documents` by `reference` alone, with no `business_id` and no `kinds` filter. ADR 0003 also notes that the same reference exists in many businesses. The broader `ILIKE` query that follows is filtered |
| ADR 0002 / README / CLAUDE.md: email and SMS go through the outbox; request code does not call the clients | Five of seven messages are sent directly from request code ([8.2](#82-side-effects-go-through-the-outbox)) |
| ADR 0001: no module changes fields on another module's records; models are private | `jobs` rows are written by `scheduling`, `invoicing` and `payments` ([5.4](#54-who-writes-what)) |
| CLAUDE.md: read settings from `settings` | Ten variables are read with `os.environ` ([section 7](#7-deployment-and-operations)) |
| README: each module has the same four-file shape | `customers` does not ([8.5](#85-module-shape)) |
| `core/clock.py`: timestamps are naive UTC | `scheduling/rules.py`: times are naive local time ([5.7](#57-time)) |
| ADR 0001: reports are read-only SQL | True, nothing in `reports` writes. One query, `revenue_by_customer`, formats its `ORDER BY` from the `sort` query-string parameter (`reports/router.py:47`, `reports/queries.py`) rather than binding it |

### 9.3 Inconsistencies within the code

- **Job status `complete` vs `completed`.** `scheduling.finish_appointment`
  sets `complete` when the last visit finishes; `jobs.complete_job` sets
  `completed`. Everything that filters on the status uses `completed`:
  the reports (`reports/queries.py`: revenue, unbilled work),
  and `jobs.reopen_job`. Invoicing checks `completed_at` rather than the
  status, so a `complete` job can still be invoiced.
- **Two totals calculations**, `jobs/pricing.py` and `invoicing/totals.py`
  ([5.6](#56-money)).
- **`refresh_token` and `token_expires_at`** on `accounting_connections` are
  stored and returned but never used.
- **`quotes.job_id`, `jobs.quote_id`, `job_line_items.part_id`** are plain
  integers in the models, while most cross-module references are foreign
  keys.

## 10. Where to start reading

In this order, about an hour:

1. `README.md`, then `docs/adr/0001` to `0003`. Short, and they explain why.
2. `app/main.py` and `app/auth/dependencies.py`: how a request arrives and
   gets its business.
3. `app/quotes/service.py` → `app/jobs/service.py` →
   `app/invoicing/service.py`: the main path, in the order the business
   follows it. These are also the three most frequently changed files in the
   last year (25, 22 and 15 commits).
4. `app/core/outbox.py`, `worker/outbox_worker.py`,
   `app/notifications/service.py`: the whole background system is these
   three files.
5. `app/payments/service.py` and `app/payments/webhooks.py`.
6. `tests/conftest.py` and `tests/helpers.py`, then one test file for the area
   you will work on.

Leave `app/scheduling/rules.py` until you need it. It is the largest file by
a wide margin, self-contained, and has not changed in the last year.

To trace one request yourself: start the stack, run
`python -m scripts.seed_demo`, sign in at `POST /api/auth/login` with the
demo credentials in `scripts/seed_demo.py`, raise an invoice, and follow
`POST /api/invoices/{id}/send` from `app/invoicing/router.py` into the
service. Then watch the worker pick the row up from `outbox_messages`.
