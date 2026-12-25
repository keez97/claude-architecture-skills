# Fieldwork architecture

How the system fits together, for an engineer who is new to it. The README
says what Fieldwork is and how to run it; the ADRs in `docs/adr/` say why the
big decisions were made. This document sits between them: what runs where,
how a request moves through the code, how the modules depend on each other,
and where the code does not yet match its own rules.

Everything here was written from the code as it stood in December 2026
(version 1.14.0). The diagrams are Mermaid and render on GitHub.

Contents

1. [The system in one picture](#1-the-system-in-one-picture)
2. [The three rules](#2-the-three-rules)
3. [Inside a request](#3-inside-a-request)
4. [The modules and how they depend on each other](#4-the-modules-and-how-they-depend-on-each-other)
5. [The data](#5-the-data)
6. [The life of a piece of work](#6-the-life-of-a-piece-of-work)
7. [Messages to customers and crew](#7-messages-to-customers-and-crew)
8. [Money: invoices and payments](#8-money-invoices-and-payments)
9. [Accounting integrations](#9-accounting-integrations)
10. [Search, reports, attachments, audit](#10-search-reports-attachments-audit)
11. [Configuration](#11-configuration)
12. [Tests](#12-tests)
13. [Where the code departs from the rules](#13-where-the-code-departs-from-the-rules)

---

## 1. The system in one picture

Fieldwork is one Python codebase (FastAPI, SQLAlchemy 2, PostgreSQL 16)
deployed as two long-running containers built from the same image, plus two
scripts run on a schedule. There is no cache, no message broker and no
second service.

```mermaid
flowchart LR
    users["Office staff and crew<br/>(API clients)"]

    subgraph prod["Production"]
        web["web container<br/>uvicorn app.main:app<br/>port 8000"]
        worker["worker container<br/>python -m worker.outbox_worker"]
        cron["scheduled scripts<br/>reindex_search: every 15 min<br/>expire_quotes: nightly"]
        db[("PostgreSQL<br/>one database, all tenants")]
        vol[["attachments volume<br/>/var/lib/fieldwork/attachments"]]
    end

    subgraph third["Third parties"]
        mail["Mail relay"]
        sms["SMS gateway"]
        pay["Paystream<br/>(card payments)"]
        acct["Xero / QuickBooks"]
    end

    users -->|"HTTPS, bearer token"| web
    web --> db
    web --> vol
    worker --> db
    cron --> db

    worker -->|"queued email"| mail
    web -.->|"some email, sent directly"| mail
    web -.->|"all SMS, sent directly"| sms
    web -->|"charge, payment link, refund"| pay
    web -->|"export invoice, read status"| acct
    pay -->|"webhook: /api/webhooks/payments"| web
    acct -->|"webhook: /api/webhooks/accounting/{provider}"| web
```

The dotted arrows are calls that the design says should go through the worker
but currently do not; see [section 7](#7-messages-to-customers-and-crew).

| Process | Entry point | What it does |
|---|---|---|
| web | `app/main.py` | The whole HTTP API under `/api`, plus `/healthz`. Interactive docs at `/api/docs` outside production. |
| worker | `worker/outbox_worker.py` | Polls `outbox_messages` and delivers them. |
| reindex | `scripts/reindex_search.py` | Rebuilds every business's search documents. |
| expire | `scripts/expire_quotes.py` | Marks sent quotes past their validity date as expired. |
| migrations | `alembic upgrade head` | Run as a release step before new containers start. |

All four Python entry points import the same `app` package and talk to the
same database. Only the web container mounts the attachments volume.

---

## 2. The three rules

Almost every design choice follows from three ADRs. Read them; they are
short.

| ADR | Rule | In the code |
|---|---|---|
| 0001 Modular monolith | A module is a directory under `app/`. It owns its tables. Other modules reach it only through its `service.py`. Reports may read any table with read-only SQL. | `app/<module>/service.py`, `app/reports/queries.py` |
| 0002 Outbox | Email and SMS are written to `outbox_messages` in the same transaction as the change, and sent later by the worker. Request code never calls the email or SMS clients. | `app/core/outbox.py`, `worker/outbox_worker.py`, `app/notifications/service.py` |
| 0003 Tenancy | All businesses share one database. Every table has `business_id`; every query filters on it; service functions take it as their second argument; it comes from the signed-in user, never from the request. | `app/auth/dependencies.py`, every `service.py` |

None of the three is enforced by the runtime. ADR 0001 says so outright: "a
module boundary is a convention held by review". The same is true of the
tenant filter: there is no row-level security and no query hook, so a query
that forgets `business_id` returns other businesses' rows. Review is the
only guard, which is why [section 13](#13-where-the-code-departs-from-the-rules)
exists.

The README ranks what matters: correct invoices and payments first, tenant
isolation second, cheap new accounting integrations third. Sections 8, 2 and
9 are where each of those lives.

---

## 3. Inside a request

Every module has the same four files, and a request passes through them in
the same order.

```mermaid
sequenceDiagram
    participant C as Client
    participant R as router.py
    participant D as auth/dependencies.py
    participant S as service.py
    participant O as other modules' service.py
    participant DB as PostgreSQL

    C->>R: POST /api/jobs (Authorization: Bearer ...)
    R->>D: get_db, get_current_user / require_role
    D->>DB: look up token hash, then user
    D-->>R: User (carries business_id and role)
    R->>S: create_job(db, business_id, data, actor_id)
    S->>O: customers_service.get_customer(db, business_id, ...)
    S->>DB: insert job, line items
    S->>O: audit_service.record(...) (same transaction)
    S->>DB: COMMIT
    S-->>R: Job
    R-->>C: 201, shaped by schemas.py
```

Things worth knowing about this path:

- **Routers hold no logic.** They declare the URL, pull the user and session
  from dependencies, call one service function and return its result.
  `schemas.py` (Pydantic) shapes the request and the response.
- **One session per request**, from `app.core.db.get_db`. Endpoints are plain
  synchronous functions, so each request occupies a threadpool thread and one
  pooled connection (pool of 5, overflow 5 per web process).
- **Service functions commit.** A helper whose docstring says "the caller
  commits" only flushes, so that it can take part in the caller's
  transaction. `audit_service.record`, `outbox.enqueue`,
  `jobs_service.add_line_item`, `jobs_service.create_job_from_quote`,
  `quotes_service.revise_from_job` and `quotes_service.release_job` are of
  this kind. The session is created with `expire_on_commit=False`, so objects
  stay usable after the commit.
- **Authentication** is an opaque bearer token. `POST /api/auth/login` checks
  a PBKDF2 password hash and issues a random token; only its SHA-256 hash is
  stored (`auth_tokens`). Tokens last 72 hours and can be revoked.
- **Authorisation** is by role: `owner`, `office`, `technician`. Routers use
  `require_role(...)`. Most writes need `owner` or `office`; changing the
  business's settings, creating and deactivating users, and connecting or
  disconnecting an accounting package need `owner`.
- **Tenancy** enters here and only here: `current_business_id` and
  `require_role` read `business_id` from the signed-in user. A record in
  another business is reported as 404, the same as one that does not exist.
- **Errors** are the exceptions in `app/core/errors.py` (`NotFound` 404,
  `Conflict` 409, `ValidationFailed` 422, `Unauthorised` 401,
  `PermissionDenied` 403, `UpstreamError` 502). A handler turns them into
  `{"error": {"code", "message", "details"}}`. Anything else is a 500.

The three places a query runs before the business is known, and so without
the tenant filter, are signing in by email, resolving a bearer token, and
matching an inbound webhook to our record by the provider's id (ADR 0003).

---

## 4. The modules and how they depend on each other

| Module | Owns (tables) | Notes |
|---|---|---|
| `core` | `outbox_messages`, `sequences` | Settings, session, errors, money, pagination, clock, security helpers. Imported by everyone. |
| `accounts` | `businesses` | The tenants and their settings: tax rate, currency, invoice prefix, due days, region, hourly rate. |
| `auth` | `users`, `auth_tokens` | Login, tokens, roles, and `dependencies.py`. |
| `audit` | `audit_entries` | `record(...)` joins the caller's transaction. |
| `customers` | `customers` | Different internal shape; see below. |
| `crews` | `crew_members`, `crew_skills`, `crew_time_off` | Working patterns, skills and certificates. Depends on `core` only. |
| `quotes` | `quotes`, `quote_lines` | Priced offers; accepting one creates a job. |
| `jobs` | `jobs`, `job_line_items`, `job_notes` | The unit of work. `pricing.py` prices jobs and quotes. |
| `scheduling` | `appointments` | `service.py` loads data and applies results; `rules.py` (about 1,300 lines, no database access) holds every scheduling rule. |
| `parts` | `parts`, `stock_movements` | Catalogue and stock; using a part can add a line to a job. |
| `invoicing` | `invoices`, `invoice_lines` | Numbering, totals, plain-text rendering, payment status. |
| `payments` | `payments` | Paystream client, card charges, payment links, manual receipts, refunds, provider webhooks. |
| `notifications` | none | Email and SMS clients, message wording, outbox handlers. No router. |
| `integrations` | `accounting_connections`, `accounting_exports` | Xero and QuickBooks. |
| `reports` | none | Read-only SQL across other modules' tables. |
| `search` | `search_documents` | A derived index, rebuilt from other modules' services. |
| `attachments` | `attachments` | Metadata in the database, bytes on the volume. |

Service-to-service calls, as they are today. `core`, `audit` (called by
almost every module that writes) and `accounts` (read by most modules for
business settings) are left out to keep the picture readable.

```mermaid
flowchart TD
    subgraph work["Work"]
        quotes
        jobs
        scheduling
        parts
    end
    subgraph people["People"]
        customers
        crews
    end
    subgraph money["Money"]
        invoicing
        payments
        integrations
    end
    subgraph derived["Derived and supporting"]
        search
        attachments
        reports
        notifications
    end

    quotes <-->|"accept creates job, job edits revise quote"| jobs
    quotes --> customers
    jobs --> customers
    scheduling --> jobs
    scheduling --> crews
    scheduling --> customers
    parts --> jobs

    invoicing --> customers
    invoicing ==>|"imports jobs.models"| jobs
    payments --> invoicing
    payments --> customers
    payments ==>|"webhooks.py imports jobs.models"| jobs
    integrations --> invoicing
    integrations --> customers

    search --> customers & jobs & quotes & invoicing
    attachments --> customers & jobs & quotes & invoicing
    reports -.->|"read-only SQL on any table"| work
    reports -.-> money
    reports --> integrations

    customers -.->|"email client"| notifications
    jobs -.->|"email client"| notifications
    scheduling -.->|"SMS client"| notifications
```

Thin arrows are calls through `service.py`, as ADR 0001 intends. Thick
arrows reach into another module's models. Dotted arrows to `notifications`
are direct calls to the email or SMS client from request code. Both are
described in [section 13](#13-where-the-code-departs-from-the-rules).

Two things in this picture surprise people:

- **`quotes` and `jobs` depend on each other.** Quotes are priced by
  `jobs_service.estimate_totals`; accepting a quote calls
  `jobs_service.create_job_from_quote`; repricing or cancelling a job calls
  back into `quotes_service`. The cycle is broken with imports inside
  functions rather than at the top of the file.
- **`customers` is built differently.** Instead of the service querying
  SQLAlchemy models, it goes through a `CustomerRepository` interface
  (`repository.py`), built by a factory (`factory.py`) with one
  implementation (`sql_repository.py`), and returns plain dataclasses
  (`domain.py`) converted by `mappers.py`. Other modules therefore receive a
  `Customer` dataclass, not an ORM row: it has helpers such as
  `display_address`, `can_receive_email` and `can_receive_sms`, and changing
  its attributes does not write to the database.

`app/tables.py` imports every module's models so that `Base.metadata` knows
the whole schema. Migrations, scripts and tests import it; a new table that
is not added there will be missing from all three.

---

## 5. The data

The main tables and how they relate. Every table also carries `business_id`
referencing `businesses`; those lines are omitted.

```mermaid
erDiagram
    businesses ||--o{ users : has
    users ||--o{ auth_tokens : holds
    users |o--o| crew_members : "may be"
    crew_members ||--o{ crew_skills : has
    crew_members ||--o{ crew_time_off : takes

    customers ||--o{ quotes : "is offered"
    customers ||--o{ jobs : "has work done"
    customers ||--o{ invoices : "is billed"

    quotes ||--o{ quote_lines : contains
    quotes |o..o| jobs : "accepted as"
    jobs ||--o{ job_line_items : contains
    jobs ||--o{ job_notes : has
    jobs ||--o{ appointments : "is visited in"
    crew_members ||--o{ appointments : attends

    parts ||--o{ stock_movements : moves
    jobs |o..o{ stock_movements : "uses stock"
    parts |o..o{ job_line_items : "billed as"

    jobs |o--o{ invoices : "is billed by"
    invoices ||--o{ invoice_lines : contains
    invoices ||--o{ payments : "is paid by"

    accounting_connections ||--o{ accounting_exports : records
    invoices |o..o{ accounting_exports : "exported in"
```

Solid lines are database foreign keys. Dotted lines are plain integer
columns with no constraint (`jobs.quote_id`, `quotes.job_id`,
`stock_movements.job_id`, `job_line_items.part_id`,
`accounting_exports.entity_id`); the database will not stop them dangling.
The same is true of the "who did it" columns (`actor_id`, `recorded_by`,
`author_id`, `uploaded_by`) and of `attachments.owner_kind` / `owner_id` and
`search_documents.kind` / `ref_id`, which point at one of several tables.

Conventions that hold across the schema:

- **Money** is integer minor units in columns ending `_cents`; rates are
  basis points in columns ending `_bp` (2000 bp is 20%). Arithmetic goes
  through `app/core/money.py`, which uses `Decimal` and rounds half-up.
- **Time** is naive UTC (`app/core/clock.py`). Dates such as `due_on` are
  UTC dates.
- **Human references** (`J-000123`, `Q-000045`, `INV-00042`) are numbered
  per business from the `sequences` table, which is read with
  `SELECT ... FOR UPDATE` so two requests cannot take the same number. The
  same reference therefore exists in many businesses.
- **Lines are copied, not shared.** Quote lines are copied to job line
  items when a quote is accepted, and job line items are copied to invoice
  lines when the invoice is raised. After that each set is independent.
- **Derived state on the parent.** `jobs`, `quotes` and `invoices` store
  their totals; `invoices.paid_cents` is a running total maintained from
  `payments`; `parts.stock_on_hand` is a running total maintained from
  `stock_movements`.

Schema changes are Alembic revisions in `migrations/versions/` (seven so
far, one per area). `migrations/env.py` takes the URL from settings and the
metadata from `app/tables.py`.

---

## 6. The life of a piece of work

The business flow is quote, job, visits, invoice, payment. The job is the
spine: four different modules move its status.

```mermaid
stateDiagram-v2
    [*] --> open: create_job or accept_quote
    open --> scheduled: assign
    scheduled --> open: last visit cancelled
    open --> in_progress: start_job
    scheduled --> in_progress: start_job or start_appointment
    in_progress --> completed: complete_job or last visit finished
    completed --> invoiced: create_invoice_from_job
    invoiced --> completed: void_invoice
    invoiced --> paid: invoice fully paid
    paid --> invoiced: card refund confirmed
    completed --> open: reopen_job
    cancelled --> open: reopen_job
    open --> cancelled: cancel_job
    scheduled --> cancelled: cancel_job
    in_progress --> cancelled: cancel_job
    completed --> cancelled: cancel_job
```

Who makes each move:

| Module | Function | Sets the job to |
|---|---|---|
| `jobs` | `create_job`, `create_job_from_quote` (called by `quotes.accept_quote`) | `open` |
| `jobs` | `start_job`, `complete_job`, `cancel_job`, `reopen_job` | `in_progress`, `completed`, `cancelled`, `open` |
| `scheduling` | `assign` | `scheduled` |
| `scheduling` | `cancel_appointment`, when no active visits remain | `open` |
| `scheduling` | `start_appointment` | `in_progress` |
| `scheduling` | `finish_appointment`, when no active visits remain | completed (see the note below) |
| `invoicing` | `create_invoice_from_job` | `invoiced` |
| `invoicing` | `void_invoice` | `completed` |
| `invoicing` | `apply_payment`, when the invoice is fully paid | `paid` |
| `payments` | `webhooks._on_charge_refunded`, when the invoice is no longer fully paid | `invoiced` |

Notes on the diagram:

- `jobs.complete_job` accepts a job in any status except completed,
  invoiced, paid or cancelled, so a job can go straight from open to
  completed. It also emails the customer.
- `scheduling.finish_appointment` currently writes the status `"complete"`
  rather than `"completed"`; see [section 13](#13-where-the-code-departs-from-the-rules).
- Invoicing does not look at the status to decide whether a job is
  finished; it requires `completed_at` to be set and the status not to be
  invoiced, paid or cancelled.
- Only a card refund confirmed by webhook moves a paid job back to
  invoiced. Refunding a manual payment reopens the invoice but leaves the
  job at `paid`.
- An invoiced or paid job cannot be edited, repriced, scheduled or
  cancelled. Void the invoice first.

The other records are simpler:

| Record | Statuses | Moves |
|---|---|---|
| Quote | `draft`, `sent`, `accepted`, `declined`, `expired` | Sending sets `valid_until`. Accepting creates the job. Editing a sent quote, or repricing its job, bumps `version`. Cancelling the job puts an accepted quote back to `sent`. The nightly script expires sent quotes past `valid_until`. |
| Appointment | `booked`, `in_progress`, `finished`, `cancelled` | Booking and moving run `rules.check_assignment`; blocking violations refuse the booking, the rest come back as warnings. |
| Invoice | `draft`, `sent`, `partially_paid`, `paid`, `void` | Only a draft can be edited. Sending queues the email. Status after a payment or refund is worked out by `totals.status_for` from `total_cents` and `paid_cents`. An invoice with payments cannot be voided. |
| Payment | `pending`, `succeeded`, `failed`, `partially_refunded`, `refunded` | Card charges and manual receipts are recorded as `succeeded` at once. Payment links start `pending` and are settled by webhook. |

Scheduling deserves a sentence of its own because it is the largest piece of
logic in the codebase. `scheduling/service.py` reads crew, job and diary
through the other modules' services, turns them into the frozen dataclasses
in `rules.py` (`CrewProfile`, `JobRequirement`, `Booking`), and asks the
rules for violations or ranked slots. `rules.py` never touches the database
or the clock, which is why it has its own test file
(`tests/test_scheduling_rules.py`) and is the place to change behaviour such
as working hours, rest, travel time, skills and certificates, or public
holidays.

---

## 7. Messages to customers and crew

The design (ADR 0002): the request writes a row to `outbox_messages` in the
same transaction as the change; the worker sends it. A message exists
exactly when its change was committed, survives restarts, and is retried.

```mermaid
sequenceDiagram
    participant C as Client
    participant I as invoicing.service
    participant DB as PostgreSQL
    participant W as outbox worker
    participant N as notifications.service
    participant M as Mail relay

    C->>I: POST /api/invoices/{id}/send
    I->>DB: invoice.status = sent
    I->>DB: outbox.enqueue("invoice_email", payload)
    I->>DB: COMMIT (both, or neither)
    I-->>C: 200

    loop every 5 s, or at once while batches are full
        W->>DB: claim_batch: SELECT ... FOR UPDATE SKIP LOCKED
        W->>N: deliver(kind, payload)
        N->>M: POST email
        alt delivered
            W->>DB: status = sent
        else failed
            W->>DB: attempts += 1, retry later
        end
        W->>DB: COMMIT (whole batch)
    end
```

How the outbox behaves:

- The payload is self-contained JSON: the handler needs nothing but the
  payload to build and send the message, and never reads the database.
- Retries back off exponentially from 30 seconds (30 s, 1 min, 2 min, 4 min,
  8 min). After six failed attempts the row is marked `failed` and left
  alone; nothing alerts on it, so look at `outbox_messages` where
  `status = 'failed'` when a customer says an email never arrived.
  `last_error` holds the reason.
- Delivery is at-least-once. A batch of up to 20 is committed together, so
  a worker that dies mid-batch will resend the ones it had already
  delivered.
- A second worker is safe to run because rows are claimed with `SKIP
  LOCKED`.
- A `kind` with no handler raises `UnknownMessageKind` and is retried like
  any other failure. Deploy the worker with the web container.

What actually goes through the outbox today, and what does not:

| Message | Sent from | Path |
|---|---|---|
| Invoice email | `invoicing.send_invoice` | outbox, kind `invoice_email` |
| Payment receipt email | `payments.enqueue_receipt` | outbox, kind `payment_receipt` |
| Welcome email | `customers.create_customer` | direct call, inside the request |
| Job completed email | `jobs.complete_job` | direct call, inside the request |
| Visit booked, moved, cancelled (SMS to customer and crew) | `scheduling.assign`, `reschedule`, `cancel_appointment` | direct call, inside the request |

The direct sends happen before the commit. If the relay or gateway fails,
the exception is not one of the `AppError` types, so the request returns a
500 and the change is not saved; if the send succeeds and the commit then
fails, the message has gone out for a change that did not happen. The SMS
client also sets no timeout. There is no outbox handler for any SMS yet.

To add a message the intended way: wording in
`app/notifications/templates.py`, a handler in the `HANDLERS` table in
`app/notifications/service.py`, and `outbox.enqueue(...)` at the call site
before the commit.

---

## 8. Money: invoices and payments

This is the part of the system the README says must be right, so it is
worth knowing exactly who writes what.

**Who owns what.** `invoicing` owns the invoice, its lines, its totals and
`paid_cents`. `payments` owns the `payments` rows and all contact with
Paystream. `payments` never touches an invoice directly: it calls
`invoicing_service.apply_payment` or `apply_refund`, which adjust
`paid_cents`, recompute the status, and move the job to `paid` when the
invoice is settled.

**Three ways money arrives.**

```mermaid
sequenceDiagram
    participant C as Client
    participant P as payments.service
    participant PS as Paystream
    participant DB as PostgreSQL
    participant I as invoicing.service
    participant WH as payments.webhooks

    Note over C,I: Card charge (office takes a card)
    C->>P: POST /api/invoices/{id}/charge
    P->>PS: create_charge (15 s timeout)
    PS-->>P: charge id, or 402 declined
    P->>DB: Payment(succeeded) + receipt in outbox + audit, COMMIT
    P->>I: apply_payment
    I->>DB: paid_cents, status, job status, COMMIT

    Note over C,WH: Payment link (customer pays on a hosted page)
    C->>P: POST /api/invoices/{id}/payment-link
    P->>PS: create_checkout_session
    P->>DB: Payment(pending, provider_session_id), COMMIT
    P-->>C: hosted page URL
    PS->>WH: POST /api/webhooks/payments (charge.succeeded, signed)
    WH->>DB: find Payment by charge id or session id
    WH->>DB: Payment(succeeded) + receipt in outbox + audit, COMMIT
    WH->>I: apply_payment
    I->>DB: paid_cents, status, job status, COMMIT
```

The third way is a manual receipt (`POST /api/invoices/{id}/payments`) for
cash, cheque or bank transfer: the same two steps as a card charge without
the call to Paystream.

**Refunds.** A manual payment is refunded at once. A card refund is
requested from Paystream and only recorded as `refund_requested_cents`; the
money is taken off the invoice when the `charge.refunded` webhook arrives.

**Webhooks from Paystream** are authenticated by the `Paystream-Signature`
header (`t=<unix time>,v1=<hmac>`), an HMAC-SHA256 over the timestamp and
raw body with `PAYMENTS_WEBHOOK_SECRET`, rejected if more than five minutes
old. The handler finds our payment by the provider's charge or session id,
which is one of the tenant-filter exceptions in ADR 0003, and takes
`business_id` from that row. `charge.succeeded` and `charge.failed` ignore a
payment that is no longer `pending`, so a repeated delivery is harmless.

**Totals.** There are two separate calculations, and they are not the same
arithmetic:

| | `jobs/pricing.py` (jobs and quotes) | `invoicing/totals.py` (invoices) |
|---|---|---|
| Rounding | each line's discount and tax rounded to whole pence, then summed | carried at full precision, each figure rounded once at the end |
| Order | discount first, tax on the discounted amount | tax first, discount taken off the amount including tax |

An invoice raised from a job is re-totalled by the invoice calculation from
the copied lines. The grand totals agree to within rounding, but the tax
and discount figures on an invoice with a discount differ from those on its
job and quote. Reports on revenue (`reports/queries.py`) read the job
figures; the accounting export sends the invoice figures.

**Numbering.** Invoice numbers come from the per-business `invoice`
sequence with the business's prefix, and are allocated when the draft is
created.

---

## 9. Accounting integrations

A business has at most one active `accounting_connections` row, holding the
provider name, the organisation id on the provider's side (Xero tenant id or
QuickBooks realm id), and an access token. Export is started by a person
(`POST /api/accounting/exports` for everything unexported, or one invoice at
a time) and runs inside the request.

```mermaid
flowchart TD
    A["integrations.service.export_invoice"] --> B["export.push_contact<br/>(create or find the customer remotely)"]
    B --> C["export.build_invoice_payload<br/>+ status_map.to_remote_status"]
    C --> D["export.push_invoice<br/>via XeroClient / QuickBooksClient"]
    D -->|ok| E["accounting_exports row: exported<br/>audit entry, COMMIT"]
    E --> F["invoicing_service.mark_exported<br/>(external id, status, URL on the invoice)"]
    D -->|"ExportError"| G["accounting_exports row: failed, COMMIT<br/>502 upstream_error"]

    H["Provider webhook<br/>/api/webhooks/accounting/{provider}"] --> I["webhooks.verify (HMAC over raw body)"]
    I --> J["webhooks.invoice_events<br/>(org id, remote invoice id) pairs"]
    J --> K["find active connection by org id,<br/>then invoice by external id"]
    K --> L["export.fetch_invoice (re-read from provider)"]
    L --> M["invoicing_service.set_external_status"]
```

The sync is one-way for state. Fieldwork pushes invoices and contacts, and
only ever reads back a status label (`invoices.external_status`) for
display and for the mismatch report (`GET /api/reports/accounting`). A
payment recorded in Xero does not mark the Fieldwork invoice paid.

Every attempt, successful or not, leaves an `accounting_exports` row, so the
export history is the place to look when a customer says an invoice is
missing from their books.

**Adding a provider.** The README says this should be routine. Today the
provider is a string compared in `if`/`elif` chains, so a new one (Sage is
next) means touching each of these:

| File | What to add |
|---|---|
| `app/integrations/<name>_client.py` | A new HTTP client (the two existing ones are the pattern). |
| `app/integrations/export.py` | A branch in `_client`, `build_contact_payload`, `build_invoice_payload`, `push_contact`, `push_invoice`; the new client's error type in the `except` clauses. |
| `app/integrations/status_map.py` | A branch in `to_local_status`, `to_remote_status`, `describe_remote`. |
| `app/integrations/webhooks.py` | A branch in `verify` and `invoice_events`. |
| `app/integrations/schemas.py` | The provider name in the `Provider` type. |
| `app/invoicing/service.py` | A branch in `mark_exported` for the link to the remote invoice. |
| `app/reports/queries.py` | A branch in `accounting_mismatches` for which status labels mean settled. |
| `app/core/config.py`, `.env.example` | API URL and webhook secret. |

Two limits to know before promising a customer anything: there is no OAuth
flow and no token refresh in this codebase (the connection is created with
tokens supplied by the caller; `refresh_token` and `token_expires_at` are
stored and never used), and access tokens are stored as plain text.

---

## 10. Search, reports, attachments, audit

**Search** is a derived table, `search_documents`: one small row per
customer, job, quote and invoice, matched with `ILIKE`. Nothing updates it
when a record changes. It is rebuilt per business by
`search_service.reindex_business`, which pages through the owning modules'
services; the script does this for every business every 15 minutes, and
`POST /api/search/reindex` does it on demand. A new record can therefore be
missing from search for up to 15 minutes. That is by design, not a bug.

**Reports** are the one sanctioned exception to module boundaries
(ADR 0001): `reports/queries.py` runs hand-written, read-only SQL across any
table and returns plain dicts; `reports/service.py` shapes them (periods,
ageing buckets, CSV). Because the SQL is text, the tenant filter is typed by
hand in every query. Check it in review.

**Attachments** keep metadata in the database and bytes on the local volume
under `<business_id>/<uuid>/<safe filename>`. Uploads are read fully into
memory, limited to 15 MB and five content types. The file is written before
the row is committed and deleted after the row's deletion is committed, so
a failure in between leaves an orphan file rather than a row with no file.
The volume is local to one host: a second web container would need shared
storage.

**Audit** is `audit_service.record(db, business_id, actor_id, action,
entity, entity_id, detail)`. It adds to the caller's transaction and does
not commit, so an entry exists exactly when the change did. Actions are
dotted strings (`invoice.sent`, `payment.refunded`). Webhook-driven changes
record `actor_id = None`.

---

## 11. Configuration

The rule is that settings come from `app.core.config.settings`, a
pydantic-settings object that reads the environment and, locally, the `.env`
file. Most of the code follows it. Four files read `os.environ` directly at
import time instead:

| File | Variables | Default if unset |
|---|---|---|
| `worker/outbox_worker.py` | `DATABASE_URL`, `OUTBOX_POLL_SECONDS`, `OUTBOX_BATCH_SIZE` | database `fieldwork_dev` on localhost; 5 s; 20 |
| `app/notifications/sms.py` | `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER` | empty key |
| `app/payments/provider.py` | `PAYMENTS_API_URL`, `PAYMENTS_API_KEY` | empty key |
| `app/attachments/storage.py` | `ATTACHMENTS_DIR`, `MAX_ATTACHMENT_BYTES` | `/var/lib/fieldwork/attachments`; 15 MB |

This matters on a laptop. `os.environ` does not see the `.env` file. Under
`docker compose` the values are injected into the container environment, so
everything works. Running `uvicorn` or the worker directly, as the README
describes, these four files fall back to their defaults unless you export
the variables in your shell: the worker connects to a database called
`fieldwork_dev` while the web process uses `fieldwork`, and attachments go
to `/var/lib/fieldwork/attachments` rather than `./var/attachments`. Until
that is tidied up, run `set -a; source .env; set +a` before starting either
process.

Per-business settings (tax rate, currency, invoice prefix, due days, quote
validity, region, hourly rate) live on the `businesses` row, not in the
environment. The environment only supplies the defaults a new business
starts with.

---

## 12. Tests

`pytest` runs everything against in-memory SQLite with the schema created
from `app/tables.py`, not from the migrations. No test touches the network:
an autouse fixture in `tests/conftest.py` replaces `requests.get` and
`requests.post` with a recorder (`outbound`) that answers every call with a
stub, lets a test script a reply with `outbound.respond(url_fragment, body)`,
and exposes what was sent as `outbound.emails`, `outbound.texts` and
`outbound.calls`. Builders for businesses, customers, jobs and so on are in
`tests/helpers.py`.

Two consequences:

- SQLite ignores `FOR UPDATE` and `SKIP LOCKED`, so the locking in
  `sequences.next_value` and `outbox.claim_batch` is not exercised by the
  tests. Concurrency behaviour is only real on PostgreSQL.
- Migrations are not tested. After adding a model, generate the revision
  and apply it to a local PostgreSQL before opening the pull request.

`tests/test_tenancy.py` is the test file for the second priority in the
README; add a case to it whenever you add a query that could cross
businesses.

---

## 13. Where the code departs from the rules

A new engineer reading the ADRs and then the code will find these. They are
listed so that nobody copies them as precedent, and so that the first three,
which are defects rather than untidiness, get fixed. Each was found by
reading the code named; none has been changed by this document.

**Tenant isolation (ADR 0003)**

1. `search.service.search`: when the search text looks like a reference
   (`J-000123`), the exact-match query on `search_documents.reference` has
   no `business_id` filter. References are numbered per business, so the
   same reference exists in most businesses, and the title of another
   business's job, quote or invoice (the invoice title includes the customer
   name and total) is returned.
2. `reports.queries.parts_usage`: the per-part query joins
   `stock_movements` to `parts` without a `business_id` filter, so the "most
   used parts" list is aggregated over every business.
3. `reports.router.revenue_by_customer`: the `sort` query parameter is
   interpolated into the `ORDER BY` of a text SQL statement without being
   checked against a list of columns. It is reachable by any `owner` or
   `office` user.

**Job status**

4. `scheduling.service.finish_appointment` sets `job.status = "complete"`.
   Everything else uses `"completed"`. Such a job can still be invoiced
   (invoicing checks `completed_at`), but until it is, it is missing from
   the unbilled-work and revenue reports, which filter on `'completed'`, and
   `jobs.reopen_job` refuses it.

**Outbox (ADR 0002)**

5. The welcome email, the job-completed email and every SMS are sent
   directly from request code ([section 7](#7-messages-to-customers-and-crew)).
   A slow or failing provider fails the user's request, and the SMS client
   has no timeout.

**Module boundaries (ADR 0001)**

6. `invoicing/service.py` and `payments/webhooks.py` import `Job` (and
   `JobLineItem`) from `app.jobs.models`, query them and set `job.status`.
7. `scheduling/service.py` obtains jobs through `jobs_service.get_job` but
   then sets `status`, `scheduled_start`, `started_at` and `completed_at` on
   them itself. Between 6 and 7, four modules write the job status, which is
   how item 4 happened.
8. `reports/router.py` calls `queries.py` directly for some endpoints and
   builds SQL fragments (item 3), so it is not a logic-free router.

**Money**

9. A payment and its effect on the invoice are two commits: the `payments`
   row is committed, then `invoicing_service.apply_payment` commits
   separately. A failure between them leaves a succeeded payment that the
   invoice does not reflect. The card charge itself happens before either.
10. The `charge.refunded` webhook handler adds the refund amount every time
    it is called; unlike `charge.succeeded` it has no check that would make
    a repeated delivery harmless.
11. Jobs and invoices are totalled by different arithmetic
    ([section 8](#8-money-invoices-and-payments)).

**Configuration**

12. Four files read `os.environ` instead of `settings`
    ([section 11](#11-configuration)).

**Not a departure, but unfinished**

13. Accounting connections have no token refresh, and tokens are stored
    unencrypted ([section 9](#9-accounting-integrations)).
14. Failed outbox messages are not surfaced anywhere but the table.
