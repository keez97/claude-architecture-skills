# Fieldwork architecture

How Fieldwork is built, as read from the code on 2026-12-25 (version 1.14.0,
commit `7d2bf7e`). It describes what the code does, including the places
where it does not follow the documented conventions. It makes no
recommendations.

Read `README.md` first for setup and `docs/adr/` for the three decisions that
shaped the code. This document picks up where those stop.

**Contents**

1. [Purpose](#1-purpose)
2. [Context: what Fieldwork talks to](#2-context-what-fieldwork-talks-to)
3. [What runs](#3-what-runs)
4. [Modules and their dependencies](#4-modules-and-their-dependencies)
5. [Data](#5-data)
6. [Key flows](#6-key-flows)
7. [Deployment and operations](#7-deployment-and-operations)
8. [Conventions, and where a new feature goes](#8-conventions-and-where-a-new-feature-goes)
9. [Where code and documents disagree](#9-where-code-and-documents-disagree)
10. [What this repository does not show](#10-what-this-repository-does-not-show)
11. [Suggested reading order](#11-suggested-reading-order)

---

## 1. Purpose

Fieldwork is job management for small trade businesses (plumbers, heating
engineers, electricians). A business quotes for work, books crew onto jobs,
tracks parts, raises invoices, takes payment and pushes invoices to its
accounting package.

The README states the scale (about 200 businesses, around 3,000 jobs a week,
a team of three) and three priorities: invoices and payments must be correct,
one business must never see another's data, and adding an accounting
integration should be routine.

The system is a JSON HTTP API. There is no user interface in this repository.

## 2. Context: what Fieldwork talks to

```mermaid
flowchart LR
    users["Business staff<br/>(owner, office, technician)"]
    cust["Customers of the business"]
    ui["Web front end<br/>app.fieldwork.example<br/>(not in this repository)"]

    fw["Fieldwork<br/>API + outbox worker + PostgreSQL"]

    mail["Mail relay"]
    sms["SMS gateway"]
    pay["Paystream<br/>(card payments)"]
    xero["Xero"]
    qbo["QuickBooks Online"]

    users -->|"use"| ui
    ui -->|"JSON over HTTP, bearer token"| fw
    fw -->|"send email (HTTP)"| mail
    fw -->|"send text (HTTP)"| sms
    mail -.->|"invoices, receipts, notices"| cust
    sms -.->|"booking texts"| cust
    fw -->|"charges, payment pages, refunds"| pay
    pay -->|"signed webhooks: charge succeeded / failed / refunded"| fw
    fw -->|"push contacts and invoices, read invoice status"| xero
    fw -->|"push customers and invoices, read invoice status"| qbo
    xero -->|"signed webhook: invoice changed"| fw
    qbo -->|"signed webhook: invoice changed"| fw
```

| External system | Client | Called from | Timeout | When the call fails |
|---|---|---|---|---|
| Mail relay | `app/notifications/email.py` | the worker (outbox messages), and directly from `customers/service.py:50` and `jobs/service.py:301` | 10 s (`email_timeout_seconds`) | `EmailError`. In the worker the message is retried. In the two direct calls the exception escapes before `db.commit()`, so the change is not saved; `EmailError` is not an `AppError`, so `core/errors.py` has no JSON mapping for it. |
| SMS gateway | `app/notifications/sms.py` | directly from `scheduling/service.py` (`assign`, `reschedule`, `cancel_appointment`) | none passed to `requests.post` | `SmsError` escapes before `db.commit()`; the booking change is not saved. Same note about `AppError`. |
| Paystream | `app/payments/provider.py` | `payments/service.py`, inside the request | 15 s | Card declined (HTTP 402): a `failed` payment row is saved and the API answers 422. Anything else, including a timeout: 502 `upstream_error`, nothing saved. |
| Xero | `app/integrations/xero_client.py` | `integrations/export.py`, inside the request | 20 s (`accounting_timeout_seconds`) | A `failed` row in `accounting_exports`, then 502. |
| QuickBooks Online | `app/integrations/quickbooks_client.py` | same | 20 s | same |

Inbound webhooks are the only unauthenticated routes apart from
`/api/register`, `/api/auth/login` and `/healthz`. Each checks an HMAC-SHA256
signature over the raw body before doing anything:

- `POST /api/webhooks/payments`: header `Paystream-Signature: t=<unix>,v1=<hex>`,
  secret `PAYMENTS_WEBHOOK_SECRET`, timestamp must be within 300 s
  (`payments/webhooks.py:27`).
- `POST /api/webhooks/accounting/{provider}`: `x-xero-signature` or
  `intuit-signature`, base64 (`integrations/webhooks.py:15`).

## 3. What runs

```mermaid
flowchart TB
    subgraph image["One Docker image (Dockerfile)"]
        web["web<br/>uvicorn app.main:app, port 8000<br/>FastAPI, synchronous endpoints"]
        worker["worker<br/>python -m worker.outbox_worker<br/>polls every 5 s, batch of 20"]
        cron1["scripts.reindex_search<br/>cron, every 15 minutes"]
        cron2["scripts.expire_quotes<br/>cron, nightly"]
    end

    db[("PostgreSQL 16<br/>one database, all tenants")]
    vol[("attachments volume<br/>/var/lib/fieldwork/attachments")]
    ext["Third-party APIs"]

    web -->|"reads and writes all tables"| db
    web -->|"reads and writes files"| vol
    web -->|"payments, accounting, some email and SMS"| ext
    worker -->|"claims outbox_messages rows"| db
    worker -->|"email"| ext
    cron1 -->|"rebuilds search_documents"| db
    cron2 -->|"marks quotes expired"| db
```

| Process | Entry point | What it does |
|---|---|---|
| web | `app/main.py` | Builds the FastAPI app, mounts fifteen routers under `/api`, serves `/healthz`. API docs at `/api/docs` except when `ENVIRONMENT=production`. |
| worker | `worker/outbox_worker.py` | Loop: claim due `outbox_messages`, deliver through `app/notifications/service.py`, mark sent or failed. Stops cleanly on SIGTERM/SIGINT after the current batch. |
| reindex | `scripts/reindex_search.py` | For every business, rebuilds its rows in `search_documents`. One business failing is logged and skipped; exit code 1 if any failed. |
| expire quotes | `scripts/expire_quotes.py` | For every business, sets `sent` quotes past `valid_until` to `expired`. |
| seed | `scripts/seed_demo.py` | One-off: a demo business for local use. |

All of them import the same `app/` package and talk to the same database.
There is no message broker and no cache (ADR 0002, README).

## 4. Modules and their dependencies

Fieldwork is a modular monolith (ADR 0001). A module is a directory under
`app/`. The standard shape is four files:

```
app/<module>/
  models.py     SQLAlchemy tables the module owns
  schemas.py    Pydantic request and response shapes
  service.py    behaviour, and the interface other modules call
  router.py     thin HTTP endpoints
```

The rule is that a module calls another module only through that module's
`service.py`. The diagram below is drawn from the actual imports. Solid
arrows follow the rule. Dashed arrows are the imports that do not.

```mermaid
flowchart TB
    search --> customers
    search --> jobs
    search --> quotes
    search --> invoicing
    attachments --> customers
    attachments --> jobs
    attachments --> quotes
    attachments --> invoicing
    reports -->|"router: active connection"| integrations
    reports -.->|"queries.py: read-only SQL on any table (allowed by ADR 0001)"| alltables[("all tables")]
    integrations --> invoicing
    integrations --> customers
    payments --> invoicing
    payments --> customers
    payments -.->|"webhooks.py imports jobs.models.Job"| jobs
    invoicing --> customers
    invoicing -.->|"service.py imports jobs.models Job, JobLineItem"| jobs
    scheduling --> jobs
    scheduling --> crews
    scheduling --> customers
    scheduling -.->|"sms client, called directly"| notifications
    parts --> jobs
    jobs <-->|"function-level imports both ways"| quotes
    jobs --> customers
    jobs -.->|"email client, called directly"| notifications
    quotes --> customers
    customers -.->|"email client, called directly"| notifications
    worker["worker/"] -->|"deliver(kind, payload)"| notifications
```

Left off the diagram because nearly everything uses them:

- `app/core`: settings, DB session, errors, clock, money, pagination, outbox,
  sequences, security.
- `app/auth/dependencies.py`: imported by every router for the signed-in user.
- `accounts.service`: `get_business` is called by jobs, quotes, invoicing,
  payments, scheduling and customers for the business's rates and settings.
- `audit.service`: `record(...)` is called by most services. Customers and
  crews do not call it.
- `accounts` → `auth` (registration creates the owner user).

### What each module is responsible for

| Module | Responsibility | Notes |
|---|---|---|
| `core` | Shared plumbing. Owns two tables: `outbox_messages` (`core/outbox.py`) and `sequences` (`core/sequences.py`). | |
| `accounts` | `businesses`, the tenant record, with per-business settings: currency, tax rate, invoice prefix, due days, hourly rate, call-out fee, region. | `list_business_ids` is what the cron scripts iterate. |
| `auth` | `users`, `auth_tokens`; login, token resolution, roles. | Roles: `owner`, `office`, `technician`. Email is unique across all businesses because it is the login. |
| `customers` | The people a business works for. | **Different shape from every other module**: `domain.py` dataclasses, an abstract `repository.py`, `sql_repository.py`, a `factory.py` with one backend (`"sql"`), and `mappers.py`. Other modules receive a `Customer` dataclass, not an ORM object. |
| `crews` | Crew members, skills with certificate expiry, time off. | |
| `quotes` | Quotes and their lines; accept, decline, expire. | Priced by calling `jobs_service.estimate_totals`. |
| `jobs` | Jobs, line items, notes; the job lifecycle; `pricing.py`. | |
| `scheduling` | `appointments`. `service.py` loads data and applies results; `rules.py` (1,291 lines) is pure logic with no database access: working hours, bank holidays by region, travel time between postcodes, skills and certificates, rest and lunch rules, slot suggestions. | `rules.py` has no commits in the last 12 months. |
| `parts` | Parts catalogue, `stock_movements`, stock on hand. | Using a part on a job calls `jobs_service.add_line_item`. |
| `invoicing` | Invoices and lines, numbering (`numbering.py`), totals (`totals.py`), plain-text rendering (`render.py`). | |
| `payments` | Card charges, hosted payment links, manual payments, refunds, Paystream webhooks. | |
| `notifications` | Email and SMS clients, message wording (`templates.py`), outbox delivery handlers (`service.py`). | No tables, no router. |
| `integrations` | Accounting connections, invoice export, status sync, accounting webhooks. | See [6.4](#64-exporting-an-invoice-to-the-accounting-package). |
| `reports` | Read-only reports. `queries.py` is raw SQL across tables; `service.py` shapes the rows. | The one module allowed to read other modules' tables. |
| `search` | `search_documents`, a rebuilt copy of customers, jobs, quotes and invoices. | See [5.3](#53-copies-and-which-copy-wins). |
| `attachments` | Files on customers, jobs, quotes and invoices. Metadata in the database, bytes on disk (`storage.py`). | |
| `audit` | `audit_entries`: who did what. `record` adds to the caller's transaction and never commits. | |

### What the change history shows

From `git log` over the last 12 months (159 commits, three authors):

- The files changed most often are `invoicing/service.py` (25 commits),
  `jobs/service.py` (22) and `quotes/service.py` (15).
- `invoicing` and `jobs` change together: 19 shared commits.
  `invoicing/service.py` and `jobs/models.py` appear in the same commit 13
  times; `invoicing/totals.py` and `jobs/pricing.py` 6 times.
- `jobs/service.py` and `quotes/service.py` change together 10 times.
- The median commit touches one module; 8% touch three or more.

These three pairs are the same ones the dependency diagram shows as tightly
bound. Expect a change to job fields or pricing to need a matching change in
invoicing or quotes.

## 5. Data

### 5.1 Stores

| Store | Holds | Written by |
|---|---|---|
| PostgreSQL (one database, all tenants) | Everything below | web, worker, cron scripts |
| Attachments volume (`ATTACHMENTS_DIR`) | Uploaded file bytes at `<business_id>/<uuid>/<safe filename>` | web only (`attachments/storage.py`) |

Schema is managed by Alembic. `migrations/versions/` has seven revisions,
`0001` to `0007`. `app/tables.py` imports every module's models so that
migrations, scripts and tests see the whole schema; a new model must be
imported there.

### 5.2 Main entities

Only the relationships are shown. Every table except `businesses` also has
`business_id` (ADR 0003); that is left off the diagram to keep it readable.

```mermaid
erDiagram
    businesses ||--o{ users : "has"
    users ||--o{ auth_tokens : "signs in with"
    businesses ||--o{ customers : "works for"
    customers ||--o{ quotes : "is offered"
    quotes ||--o{ quote_lines : "has"
    quotes |o--o| jobs : "becomes (ids on both sides, no FK)"
    customers ||--o{ jobs : "has"
    jobs ||--o{ job_line_items : "has"
    jobs ||--o{ job_notes : "has"
    jobs ||--o{ appointments : "is visited in"
    crew_members ||--o{ appointments : "attends"
    crew_members ||--o{ crew_skills : "holds"
    crew_members ||--o{ crew_time_off : "takes"
    parts ||--o{ stock_movements : "moves in"
    jobs |o--o{ stock_movements : "uses (no FK)"
    jobs |o--o{ invoices : "is billed by"
    customers ||--o{ invoices : "is billed"
    invoices ||--o{ invoice_lines : "has"
    invoices ||--o{ payments : "is paid by"
    businesses ||--o{ accounting_connections : "connects"
    accounting_connections ||--o{ accounting_exports : "logs"
```

Tables with no relationships drawn: `audit_entries`, `attachments`
(`owner_kind` + `owner_id`, polymorphic, no FK), `search_documents`
(`kind` + `ref_id`, no FK), `outbox_messages`, `sequences`.

Things to know about the data:

- **Money** is integer pence; rates are basis points (`core/money.py`).
  Quantities on lines are floats.
- **Timestamps** are naive UTC (`core/clock.py`).
- **References** such as `J-000123`, `Q-000045`, `INV-00042` come from
  `core/sequences.py`: one row per business and name, locked with
  `SELECT ... FOR UPDATE`, so numbers are per business and the same reference
  exists in many businesses. An invoice takes its number when the draft is
  created.
- **Lines are copied, not shared.** Accepting a quote copies its lines to the
  job (`jobs/service.py:154`). Invoicing a job copies the job's lines to the
  invoice (`invoicing/service.py:177`). After that each set is independent,
  with one exception: replacing a job's line items rewrites the originating
  quote's lines and bumps its version (`quotes_service.revise_from_job`).
- **Accounting tokens** (`access_token`, `refresh_token`) are stored as plain
  text columns in `accounting_connections`.
- **Login tokens** are stored only as SHA-256 hashes; passwords as
  PBKDF2-SHA256 (`core/security.py`).

### 5.3 Copies, and which copy wins

| Data | Authoritative | Copy | How the copy is kept up to date |
|---|---|---|---|
| Customers, jobs, quotes, invoices | their own tables | `search_documents` | Rebuilt per business by `search.service.reindex_business`: from cron every 15 minutes (README) and on demand through `POST /api/search/reindex`. Nothing updates it when a record changes, so search results can be up to one reindex interval old. |
| Amount paid on an invoice | `payments` rows | `invoices.paid_cents` and `invoices.status` | `invoicing_service.apply_payment` / `apply_refund`, called by payments **after** the payment row has been committed, in a second transaction. |
| Whether a job is invoiced or paid | `invoices` | `jobs.status` | Written by invoicing and payments directly (see below). |
| Invoice in the accounting package | Fieldwork's invoice | the remote invoice | Pushed once on export. Fieldwork never changes its own invoice status from the remote one; it stores the remote status as text in `invoices.external_status` and `GET /api/reports/accounting` lists the ones that disagree. |
| Stock level | `stock_movements` (the ledger) | `parts.stock_on_hand` | Both written together in `parts/service.py:_move`. |
| Job and quote totals | computed from lines | `subtotal_cents`, `tax_cents`, `total_cents` columns | Recomputed by `_reprice` / `_retotal` whenever lines or discount change. |

### 5.4 Who writes `jobs.status`

Job status is a free string column with no enumerated list in
`jobs/models.py`. Four modules write it:

| Value | Set by |
|---|---|
| `open` | `jobs/service.py` (create, reopen); `scheduling/service.py:383` when the last active appointment is cancelled |
| `scheduled` | `scheduling/service.py:270` (`assign`) |
| `in_progress` | `jobs/service.py:277`; `scheduling/service.py:420` (`start_appointment`) |
| `completed` | `jobs/service.py:289` (`complete_job`); `invoicing/service.py` (`void_invoice` puts the job back) |
| `complete` | `scheduling/service.py:457` (`finish_appointment`, when no visits remain) |
| `invoiced` | `invoicing/service.py:191`; `payments/webhooks.py` after a refund |
| `paid` | `invoicing/service.py` (`apply_payment`, when the invoice is fully paid) |
| `cancelled` | `jobs/service.py:314` |

Note the two spellings: finishing the last appointment sets `complete`,
everything else uses `completed`. The report queries filter on `'completed'`
(`reports/queries.py:45`, `:66`, `:86`), so a job finished through scheduling
does not appear in revenue or unbilled-work reports until it is invoiced.
Invoicing a job checks `completed_at`, not the status, so it works either way.

### 5.5 Two ways of totalling

Jobs and quotes are priced by `jobs/pricing.py`; invoices by
`invoicing/totals.py`. They are separate implementations with different
methods:

| | `jobs/pricing.py` | `invoicing/totals.py` |
|---|---|---|
| Rounding | each line's discount and tax rounded to whole pence, then summed | carried at full precision, rounded once at the end |
| Discount | taken off each line before tax | taken off the tax-inclusive amount |
| `tax_cents` | tax on the discounted amount | tax on the undiscounted taxable amount |
| `discount_cents` | discount on the pre-tax amount | discount on the amount including tax |

Algebraically the two arrive at the same total, apart from rounding. They
split it differently between tax and discount whenever there is a discount.
Reports use the job's figures (`reports/queries.py`); the accounting export
uses the invoice's (`integrations/export.py`).

## 6. Key flows

Every authenticated request starts the same way:

1. The router declares `Depends(current_business_id)`, `get_current_user` or
   `require_role(...)` from `app/auth/dependencies.py`.
2. That reads the `Authorization: Bearer` header, hashes the token, looks it
   up in `auth_tokens` (not revoked, not expired; lifetime 72 hours by
   default) and loads the user.
3. `business_id` comes from the user and is passed as the second argument to
   every service function. It never comes from the URL or body.
4. `get_db` gives the request one SQLAlchemy session. Services commit.
5. A service raises an exception from `core/errors.py`; the handler turns it
   into `{"error": {"code", "message", "details"}}`. A record in another
   business is a 404, the same as one that does not exist.

### 6.1 Quote to job to booked visit

```mermaid
sequenceDiagram
    actor Office
    participant Q as quotes.service
    participant J as jobs.service
    participant S as scheduling.service
    participant R as scheduling.rules
    participant SMS as SMS gateway
    participant DB as PostgreSQL

    Office->>Q: POST /api/quotes (lines, discount)
    Q->>J: estimate_totals(lines)
    Q->>DB: insert quote Q-000045 (draft), commit
    Office->>Q: POST /api/quotes/{id}/send
    Q->>DB: status sent, valid_until set, commit
    Office->>Q: POST /api/quotes/{id}/accept
    Q->>J: create_job_from_quote(quote)
    J->>DB: insert job J-000123 with copied lines (flush only)
    Q->>DB: quote accepted, job_id set, commit (one transaction)
    Office->>S: POST /api/schedule/appointments
    S->>R: check_assignment(profile, requirement, start, diary)
    R-->>S: violations (blocking or warning)
    S->>DB: insert appointment, job status scheduled (flush)
    S->>SMS: text crew member and customer
    S->>DB: commit
    S-->>Office: appointment + warnings
```

1. `quotes/service.py:create_quote` takes the tax rate from the business,
   numbers the quote and prices it through `jobs_service.estimate_totals`.
2. `mark_sent` sets `valid_until` from the business's `quote_valid_days`.
3. `accept_quote` (`quotes/service.py:163`) rejects anything not `sent` or
   past its validity, then calls `jobs_service.create_job_from_quote`, which
   flushes without committing. The quote and the new job are committed
   together.
4. `scheduling/service.py:assign` builds plain rule inputs (`_profile`,
   `_requirement`, `_diary_around`), runs `rules.check_assignment`, and
   raises 422 with the list of problems if any violation is blocking.
   Non-blocking violations come back as warnings.
5. It inserts the appointment, sets the job to `scheduled`, then sends texts
   to the crew member and customer **before** committing.

On failure: if the SMS gateway errors, the exception leaves `assign` before
`db.commit()` and the booking is not saved. If the first text succeeds and
the second fails, the first has already been sent. Nothing in `assign` locks
the crew member's diary between reading it and inserting the appointment.

`GET /api/schedule/slots` (`suggest_slots`) and `POST /api/schedule/check`
use the same rules without booking.

### 6.2 Invoicing a job and emailing the invoice

```mermaid
sequenceDiagram
    actor Office
    participant I as invoicing.service
    participant DB as PostgreSQL
    participant W as outbox worker
    participant N as notifications.service
    participant Mail as Mail relay

    Office->>I: POST /api/invoices/from-job/{job_id}
    I->>DB: read jobs and job_line_items directly
    I->>DB: next invoice number (row lock on sequences)
    I->>DB: insert invoice + lines (draft), job status invoiced, audit, commit
    Office->>I: POST /api/invoices/{id}/send
    I->>DB: status sent, insert outbox_messages(invoice_email), audit, commit
    I-->>Office: 200
    loop every 5 s
        W->>DB: SELECT pending, due ... FOR UPDATE SKIP LOCKED (limit 20)
        W->>N: deliver(kind, payload)
        N->>Mail: POST email
        W->>DB: mark sent / failed, commit batch
    end
```

1. `invoicing/service.py:create_invoice_from_job` (`:132`) queries `Job` and
   `JobLineItem` itself rather than going through `jobs.service`. It refuses
   jobs that are already invoiced, cancelled, unfinished (`completed_at` is
   null) or have no lines.
2. It copies the job's lines, discount and tax rate, totals the invoice with
   `invoicing/totals.py`, and sets `job.status = "invoiced"` in the same
   transaction.
3. A draft can be edited (`replace_lines`); anything else must be voided and
   raised again.
4. `send_invoice` (`:232`) requires a total above zero and a customer email.
   It writes the whole email payload, including the rendered invoice text and
   the pay URL, into `outbox_messages` in the same transaction as the status
   change (ADR 0002). The request never talks to the mail relay.
5. The worker (`worker/outbox_worker.py:process_batch`) claims rows with
   `FOR UPDATE SKIP LOCKED`, calls `notifications_service.deliver`, and
   commits once per batch.

On failure: a delivery exception calls `outbox.mark_failed`
(`core/outbox.py:71`): attempts are counted and the message is rescheduled
with exponential backoff from 30 s (`outbox_retry_base_seconds`). At 6
attempts (`outbox_max_attempts`) the status becomes `failed` and the worker
stops picking it up. No code in the repository re-queues or reports failed
messages. If the worker dies mid-batch the batch's transaction is lost and
those messages are delivered again, so delivery is at-least-once.

Only two message kinds have handlers (`notifications/service.py:44`):
`invoice_email` and `payment_receipt`.

### 6.3 Taking a payment

There are three ways in, all in `app/payments/service.py`.

```mermaid
sequenceDiagram
    actor Office
    participant P as payments.service
    participant PS as Paystream
    participant I as invoicing.service
    participant DB as PostgreSQL
    participant WH as payments.webhooks

    rect rgba(128,128,128,0.15)
    note over Office,DB: Card charge (synchronous)
    Office->>P: POST /api/invoices/{id}/charge
    P->>PS: POST /charges (amount, source, metadata)
    PS-->>P: charge id
    P->>DB: insert payment succeeded + receipt outbox row + audit, commit
    P->>I: apply_payment(invoice, amount)
    I->>DB: paid_cents, invoice status, job status paid if settled, commit
    end

    rect rgba(128,128,128,0.15)
    note over Office,WH: Payment link (asynchronous)
    Office->>P: POST /api/invoices/{id}/payment-link
    P->>PS: POST /checkout/sessions
    P->>DB: insert payment pending (provider_session_id), commit
    P-->>Office: hosted page URL
    PS->>WH: POST /api/webhooks/payments charge.succeeded (signed)
    WH->>DB: find payment by charge id, then session id
    WH->>DB: payment succeeded + receipt outbox row + audit, commit
    WH->>I: apply_payment(invoice, amount)
    end
```

**Card charge** (`charge_invoice`, `:83`)

1. Checks the invoice is `sent` or `partially_paid` and the amount is within
   the balance.
2. Calls Paystream before writing anything. The request carries no
   idempotency key.
3. On success, commits the `payments` row together with the receipt outbox
   message and audit entry, then calls `invoicing_service.apply_payment`,
   which commits separately.

**Manual payment** (`record_manual_payment`): cash, cheque or bank transfer.
Same two commits, no provider call.

**Payment link** (`create_payment_link`): creates a hosted page for the full
balance and stores a `pending` payment. The payment completes when Paystream
calls the webhook.

**Webhooks** (`payments/webhooks.py`)

- `charge.succeeded` and `charge.failed` return `already_recorded` unless the
  payment is still `pending`, so a replayed event changes nothing.
- `charge.refunded` adds the refund amount each time it is received; it has
  no equivalent check.
- The payment is looked up by provider id without a `business_id` filter.
  ADR 0003 lists this as one of the permitted exceptions; the payment row
  then supplies the business.
- Unknown event types are logged and acknowledged as `ignored`.

**Refunds** (`request_refund`, `:215`): owner only. A card refund is
requested from Paystream and recorded as `refund_requested_cents`; it takes
effect when `charge.refunded` arrives. A manual payment is refunded
immediately. Either way `invoicing_service.apply_refund` lowers
`paid_cents`; after a webhook refund, `payments/webhooks.py` also sets the
job back from `paid` to `invoiced` itself.

On failure:

- Card declined: a `failed` payment is saved, 422.
- Paystream unreachable, slow (15 s) or 5xx: 502, nothing saved. The code
  does not check afterwards whether the charge went through.
- Because the payment row and the invoice update are separate commits, a
  failure between them leaves a `succeeded` payment with an invoice that
  still shows the old `paid_cents`. Nothing in the repository reconciles the
  two.

### 6.4 Exporting an invoice to the accounting package

```mermaid
sequenceDiagram
    actor Office
    participant G as integrations.service
    participant E as integrations.export
    participant A as Xero or QuickBooks
    participant I as invoicing.service
    participant DB as PostgreSQL

    Office->>G: POST /api/accounting/exports/invoices/{id}
    G->>E: push_contact(connection, customer)
    E->>A: upsert contact (Xero) / find or create customer (QuickBooks)
    G->>E: build_invoice_payload, push_invoice
    E->>A: create invoice
    A-->>E: remote id
    G->>DB: accounting_exports row (exported), audit, commit
    G->>I: mark_exported(provider, external_id)
    I->>DB: invoice external_* fields, commit
    A->>G: POST /api/webhooks/accounting/{provider} (invoice changed)
    G->>A: re-read the invoice
    G->>I: set_external_status(label)
```

1. A business has one active `accounting_connections` row at a time;
   connecting a new package deactivates the old one
   (`integrations/service.py:connect`). The access token arrives in the
   request body of `POST /api/accounting/connections`.
2. `export_invoice` (`:107`) refuses drafts and invoices already exported to
   the same provider, pushes the customer, then the invoice.
3. `POST /api/accounting/exports` (`export_pending`) does the same for up to
   100 unexported invoices in one request, one after another.
4. Webhooks say only that an invoice changed, so each one is reduced to
   (organisation id, remote invoice id), the invoice is re-read, and only
   `invoices.external_status` is updated.

On failure: a provider error saves a `failed` export row and returns 502;
`export_pending` counts it and carries on. As with payments, the export row
and the invoice's `external_id` are separate commits.

**Where provider-specific code lives.** There is no provider interface;
each place branches on `"xero"` / `"quickbooks"`. A third provider touches
all of these:

| File | What branches |
|---|---|
| `integrations/<provider>_client.py` | the HTTP client (one per provider) |
| `integrations/export.py` | `_client`, `build_contact_payload`, `build_invoice_payload`, `push_contact`, `push_invoice` |
| `integrations/status_map.py` | status translation both ways |
| `integrations/webhooks.py` | `verify`, `invoice_events` |
| `integrations/schemas.py` | accepted provider names |
| `invoicing/service.py:mark_exported` | the link to the invoice in the provider's UI |
| `reports/queries.py:accounting_mismatches` | settled / unsettled remote statuses |
| `core/config.py`, `.env.example` | API URL and webhook secret |

## 7. Deployment and operations

**Build.** One `Dockerfile` (`python:3.12-slim`) installs `requirements.txt`
and copies `app/`, `worker/` and `scripts/`. The default command is uvicorn
with no worker count set, so one web process. The worker is the same image
with a different command.

**Local.** `docker-compose.yml` runs `db` (PostgreSQL 16), `web` and
`worker`. Only `web` mounts the attachments volume. See the README for the
non-Docker route.

**Production.** The README says: one web container and one worker container
in front of a single PostgreSQL database, attachments on a mounted volume,
migrations run as a release step before new containers start, and whoever is
on call looks after it. None of that is defined in this repository (see
[section 10](#10-what-this-repository-does-not-show)).

**Configuration.** `app/core/config.py` defines `Settings`, read from the
environment or `.env`. Four files read `os.environ` directly instead:

| File | Variables |
|---|---|
| `app/notifications/sms.py` | `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER` |
| `app/payments/provider.py` | `PAYMENTS_API_URL`, `PAYMENTS_API_KEY` |
| `app/attachments/storage.py` | `ATTACHMENTS_DIR`, `MAX_ATTACHMENT_BYTES` |
| `worker/outbox_worker.py` | `DATABASE_URL`, `OUTBOX_POLL_SECONDS`, `OUTBOX_BATCH_SIZE` |

These see real environment variables only, not values that exist only in a
`.env` file (compose's `env_file` does export them). The worker's fallback
database is `fieldwork_dev`, while `Settings` falls back to `fieldwork`.
`MAX_ATTACHMENT_BYTES` is not in `.env.example`.

**Scheduled work.** The README lists reindex (every 15 minutes) and quote
expiry (nightly). The cron entries themselves are not in the repository.
Quote expiry for one business is also available as `POST /api/quotes/expire`.

**Observability.** Plain-text logs to stdout from web and worker
(`core/logging.py`). `/healthz` returns a fixed `{"status": "ok"}` without
touching the database. `audit_entries` records business actions and is
readable through `/api/audit`. There are no metrics, tracing or alerting
hooks in the code.

**Tests.** `pytest` runs against in-memory SQLite with `requests.get` and
`requests.post` replaced by the `outbound` recorder in `tests/conftest.py`.
Tests build the schema with `metadata.create_all`, not through the Alembic
migrations. `ruff check .` is the linter. No CI configuration is in the
repository.

## 8. Conventions, and where a new feature goes

The rules are in `CLAUDE.md` and the ADRs. In short:

| Rule | Where it is followed | Exceptions in the code |
|---|---|---|
| Call another module only through its `service.py` | most modules | `invoicing/service.py:19` and `payments/webhooks.py:20` import `app.jobs.models` |
| Only the owning module writes its records | most modules | `jobs.status` and job timestamps are written by invoicing, payments and scheduling ([5.4](#54-who-writes-jobsstatus)) |
| Email and SMS go through the outbox | invoice email, payment receipt | welcome email (`customers/service.py:50`), job-completed email (`jobs/service.py:301`), all booking texts (`scheduling/service.py:291`, `:352`, `:403`) |
| Every query filters on `business_id` | services and most report queries | the three lookups ADR 0003 permits, plus the exact-reference lookup in `search/service.py:167` and the per-part query in `reports/queries.py:201` |
| Settings come from `app.core.config.settings` | most modules | the four files in [section 7](#7-deployment-and-operations) |
| Routers hold no logic | most routers | `reports/router.py` calls `queries.py` directly and builds the `ORDER BY` text from the `sort` query parameter (`:47`) |
| Service functions commit; helpers documented "the caller commits" only flush | throughout | `auth.service.create_user` takes a `commit=False` flag instead |
| Money is integer pence | throughout | accounting payloads convert to float pounds (`integrations/export.py:_pounds`) |

**Adding things** (from `CLAUDE.md`, checked against the code):

- *An endpoint*: shape in `schemas.py`, behaviour in `service.py` with
  `(db, business_id, ...)` as the first arguments, a thin function in
  `router.py` that takes `business_id` or `user` from
  `app/auth/dependencies.py`. Call `audit_service.record` before the commit.
- *A table*: model in the module's `models.py` with a `business_id` column,
  import it in `app/tables.py`, then
  `alembic revision --autogenerate -m "..."`.
- *A message to a customer*: wording in `notifications/templates.py`, a
  handler in `notifications/service.py:HANDLERS`, `outbox.enqueue(...)` in
  the same transaction as the change. The payload must carry everything the
  handler needs; the worker does not read other tables.
- *A new module*: add its router to `ROUTERS` in `app/main.py`.
- *Something another module needs from yours*: add a function to your
  `service.py`.
- *A report*: SQL in `reports/queries.py` with
  `WHERE ... business_id = :business_id`, shaping in `reports/service.py`.
- *A test*: builders in `tests/helpers.py`; script third-party replies with
  `outbound.respond(...)`; `tests/test_tenancy.py` holds the cross-business
  checks.

## 9. Where code and documents disagree

Collected in one place. Each is a statement of what the code does.

1. **Outbox.** ADR 0002 and `CLAUDE.md` say request code does not call the
   email or SMS clients. Five call sites do
   ([section 8](#8-conventions-and-where-a-new-feature-goes)). Templates
   exist for these messages, but no outbox handlers.
2. **Module boundaries.** ADR 0001 says a module's models are private and no
   module changes another's records. Invoicing and payments import job
   models; invoicing, payments and scheduling write job fields.
3. **Tenancy.** ADR 0003 says every query filters on `business_id` apart
   from three named lookups. `search/service.py:167` matches a typed
   reference (`INV-00042`, `J-000123`) against `search_documents.reference`
   with no `business_id` condition, and adds those rows to the results ahead
   of the filtered query. References are numbered per business, so the same
   reference exists in many businesses. Separately, the second query in
   `reports/queries.py:parts_usage` (the per-part breakdown, `:201`) has no
   `business_id` condition; the summary query above it does. That report is
   served by `GET /api/reports/parts`.
4. **Job status.** `complete` (`scheduling/service.py:457`) versus
   `completed` everywhere else ([5.4](#54-who-writes-jobsstatus)).
5. **Configuration.** `CLAUDE.md` says to read settings from `settings`;
   four files use `os.environ`.
6. **Module shape.** The README describes one four-file shape. `customers`
   uses a repository/domain/mapper layout, and `notifications` has neither
   models nor a router.
7. **Report sorting.** `GET /api/reports/revenue/customers` places the
   `sort` query parameter into the SQL text
   (`reports/router.py:47` → `reports/queries.py:49`). Every other value in
   `queries.py` is a bound parameter.
8. **Accounting tokens.** `refresh_token` and `token_expires_at` are stored
   on connect, and nothing in the repository reads them afterwards.
9. **Totals.** Two implementations with different tax and discount splits
   ([5.5](#55-two-ways-of-totalling)).

## 10. What this repository does not show

- **The front end.** `public_base_url` points at `app.fieldwork.example`, and
  emails link to `/pay/<invoice number>` there. No route in this API serves
  that path.
- **Production infrastructure.** Hosting, the reverse proxy and TLS, how the
  two containers are run and restarted, how releases and the migration step
  are triggered, backups of the database and the attachments volume.
- **CI.** No pipeline definition.
- **Cron.** Where and how the two scheduled scripts are run.
- **Monitoring and alerting.** Including anything that watches for `failed`
  outbox messages or a stopped worker.
- **Accounting OAuth.** How access tokens are obtained and refreshed before
  being posted to `/api/accounting/connections`.
- **Third-party account setup.** Webhook registration with Paystream, Xero
  and QuickBooks.
- **Load and latency figures.** The README's "200 businesses, 3,000 jobs a
  week" is the only sizing in the repository.

## 11. Suggested reading order

For someone new, in about this order:

1. `README.md`, then `docs/adr/0001` to `0003`.
2. `app/main.py` and `app/auth/dependencies.py`: how a request arrives and
   gets its business.
3. `app/core/db.py`, `errors.py`, `outbox.py`, `sequences.py`, `money.py`.
4. One ordinary module end to end: `app/parts/` (router → service → models).
5. The main line of the product: `quotes/service.py` → `jobs/service.py` →
   `scheduling/service.py` → `invoicing/service.py` →
   `payments/service.py` and `payments/webhooks.py`.
6. `worker/outbox_worker.py` and `app/notifications/service.py`.
7. `app/integrations/service.py` and `export.py`.
8. `tests/conftest.py` and `tests/helpers.py`, then `tests/test_tenancy.py`
   and `tests/test_payments.py` as examples.

Leave `app/scheduling/rules.py` until you need it. It is large, self-contained
and settled; `tests/test_scheduling_rules.py` is the quickest way in.
