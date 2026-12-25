# Fieldwork architecture

This is a guided tour of how Fieldwork fits together, written for an engineer
who is new to the codebase. It describes the code as it is in the repository
today, including the places where it does not follow its own rules.

Read these alongside it:

- `README.md` for what the product does, how to run it and the conventions.
- `docs/adr/` for the three decisions that shaped everything else: the modular
  monolith (0001), the outbox (0002) and tenancy (0003).
- `CLAUDE.md` for the short checklist of conventions and "how to add a thing".

Contents:

1. [The system in one picture](#1-the-system-in-one-picture)
2. [What runs](#2-what-runs)
3. [How a request is handled](#3-how-a-request-is-handled)
4. [Tenancy](#4-tenancy)
5. [Modules and how they depend on each other](#5-modules-and-how-they-depend-on-each-other)
6. [The main flow: quote to payment](#6-the-main-flow-quote-to-payment)
7. [Money](#7-money)
8. [Payments](#8-payments)
9. [The outbox and the worker](#9-the-outbox-and-the-worker)
10. [Accounting integrations](#10-accounting-integrations)
11. [Search, reports, attachments, audit](#11-search-reports-attachments-audit)
12. [Data model](#12-data-model)
13. [Configuration](#13-configuration)
14. [Tests](#14-tests)
15. [Where the code departs from the rules](#15-where-the-code-departs-from-the-rules)
16. [What the repository does not tell you](#16-what-the-repository-does-not-tell-you)

---

## 1. The system in one picture

```mermaid
flowchart LR
    users["Office staff, owners,<br/>technicians<br/>(API clients)"]

    subgraph fieldwork["Fieldwork (one image, built from Dockerfile)"]
        web["web<br/>uvicorn app.main:app<br/>FastAPI, sync endpoints"]
        worker["worker<br/>python -m worker.outbox_worker<br/>polls the outbox"]
        scripts["scheduled scripts<br/>reindex_search (15 min)<br/>expire_quotes (nightly)"]
    end

    db[("PostgreSQL 16<br/>one database,<br/>all businesses")]
    vol[("attachments volume<br/>/var/lib/fieldwork/attachments")]

    mail["Mail relay"]
    sms["SMS gateway"]
    pay["Paystream<br/>(card payments)"]
    acct["Xero / QuickBooks"]

    users -->|"HTTPS, bearer token"| web
    web --> db
    web --> vol
    worker --> db
    scripts --> db

    worker -->|"invoice emails, receipts"| mail
    web -.->|"welcome and job-completed<br/>emails (see section 15)"| mail
    web -.->|"appointment texts<br/>(see section 15)"| sms
    web -->|"charge, payment link, refund"| pay
    pay -->|"webhook: charge succeeded,<br/>failed, refunded"| web
    web -->|"push contact and invoice,<br/>read invoice"| acct
    acct -->|"webhook: invoice changed"| web
```

Solid arrows are the designed paths. The two dashed arrows are calls the web
process makes directly that the conventions say should go through the outbox;
section 15 lists them.

There is no cache, no message broker and no second service. Everything that
needs to be remembered is in PostgreSQL, except attachment file contents,
which are on the volume.

## 2. What runs

| Process | Started by | What it does | Code |
|---|---|---|---|
| web | `uvicorn app.main:app` (the image's default command) | Serves the whole API under `/api`, plus `/healthz`. Receives third-party webhooks. | `app/main.py` |
| worker | `python -m worker.outbox_worker` | Loop: claim due outbox rows, deliver each, mark sent or failed. | `worker/outbox_worker.py` |
| reindex | `python -m scripts.reindex_search`, every 15 minutes | Rebuilds the search index for every business. | `scripts/reindex_search.py` |
| expire quotes | `python -m scripts.expire_quotes`, nightly | Marks sent quotes past `valid_until` as expired. | `scripts/expire_quotes.py` |
| migrations | `alembic upgrade head`, as a release step before new containers start | Applies schema changes. | `migrations/versions/` |

`docker-compose.yml` defines `db`, `web` and `worker`. The attachments volume
is mounted into `web` only. Nothing in the repository schedules the two
scripts; see section 16.

The API docs page (`/api/docs`) is served in every environment except
`production`.

## 3. How a request is handled

Every module has the same three layers, and a request passes through them in
the same order.

```mermaid
sequenceDiagram
    participant C as Client
    participant R as router.py
    participant D as auth/dependencies.py
    participant S as service.py
    participant O as other modules' service.py
    participant DB as PostgreSQL

    C->>R: POST /api/... with a bearer token
    R->>D: require_role(...) or current_business_id
    D->>DB: look up token hash, then user
    D-->>R: User (carries business_id and role)
    R->>S: service.fn(db, business_id, ..., actor_id=user.id)
    S->>O: reads and writes owned by other modules
    S->>DB: own queries, all filtered by business_id
    S->>DB: audit entry and outbox rows, same transaction
    S->>DB: COMMIT
    S-->>R: ORM object(s)
    R-->>C: JSON shaped by schemas.py
```

What to know about each step:

- **Routers hold no logic.** They declare the path, the request and response
  schemas, the role needed, and call one service function.
- **One database session per request**, from `app.core.db.get_db`. Endpoints
  are ordinary synchronous functions.
- **Service functions commit.** A helper whose docstring says "the caller
  commits" only flushes (`outbox.enqueue`, `audit_service.record`,
  `quotes_service.revise_from_job`, `quotes_service.release_job`,
  `jobs_service.create_job_from_quote`). Because each service function
  commits, a service that calls a committing function in another module ends
  up with more than one transaction per request. That matters most in
  payments; see section 8.
- **Errors** are the exceptions in `app/core/errors.py`. They become
  `{"error": {"code", "message", "details"}}` with the matching status code.
- **Lists** use limit/offset pagination from `app/core/pagination.py`
  (default 50, maximum 200).

### Authentication and roles

- Sign-in (`POST /api/auth/login`) checks a PBKDF2 password hash and issues an
  opaque bearer token. Only the SHA-256 of the token is stored
  (`auth_tokens.token_hash`). Tokens last `TOKEN_TTL_HOURS` (72 by default)
  and can be revoked.
- A user has one role: `owner`, `office` or `technician`. Endpoints ask for
  roles with `require_role(...)`. Endpoints that use `get_current_user` or
  `current_business_id` accept any signed-in user.
- Email addresses are unique across all businesses, because the email is the
  login.
- Endpoints with no bearer token: `POST /api/register`,
  `POST /api/auth/login`, the two webhook endpoints (which check a signature
  instead) and `/healthz`.

## 4. Tenancy

Every business shares one database and one set of tables (ADR 0003).
Isolation is by convention, not by the database:

- Every table except `businesses` has a `business_id` column.
- The `business_id` for a request comes from the signed-in user, never from
  the URL or body.
- Service functions take `(db, business_id, ...)` and every query filters on
  it. A record in another business is a 404.
- Three kinds of lookup legitimately run without the filter, because they are
  how the business is found: sign-in by email, resolving a bearer token, and
  matching a webhook to a record by the provider's id.

There is no row-level security and no query hook that adds the filter for
you. A query that forgets `business_id` returns other businesses' rows and
nothing stops it. `tests/test_tenancy.py` covers customers, jobs and invoices.
Two queries currently miss the filter; see section 15.

## 5. Modules and how they depend on each other

The README has the table of what each module owns. This diagram shows which
module calls which. Three things are left out to keep it readable, because
almost everything uses them: `core`, `audit` (most write paths record an
entry) and `accounts` (most services read the business's settings). Every
router also imports `auth/dependencies.py`.

```mermaid
flowchart TD
    quotes --> customers
    quotes <-->|"lazy imports,<br/>both directions"| jobs
    jobs --> customers
    scheduling --> jobs
    scheduling --> crews
    scheduling --> customers
    parts --> jobs
    invoicing --> customers
    invoicing ==>|"imports jobs.models"| jobs
    payments --> invoicing
    payments --> customers
    payments ==>|"imports jobs.models"| jobs
    integrations --> invoicing
    integrations --> customers
    search --> customers
    search --> jobs
    search --> quotes
    search --> invoicing
    attachments --> customers
    attachments --> jobs
    attachments --> quotes
    attachments --> invoicing
    reports -.->|"read-only SQL<br/>over any table"| tables[("all tables")]
    reports --> integrations

    jobs -.->|"email client"| notifications
    customers -.->|"email client"| notifications
    scheduling -.->|"SMS client"| notifications
    worker(["worker"]) --> notifications
```

Thin arrows are calls through the other module's `service.py`, which is the
rule. Thick arrows are imports of another module's models, and dashed arrows
into `notifications` are direct uses of the email and SMS clients from request
code; both are against the rules and are listed in section 15.

Other things worth knowing:

- **`jobs` and `quotes` depend on each other.** Quotes are priced with
  `jobs_service.estimate_totals` and accepting a quote creates a job; a job
  that is repriced or cancelled updates its quote. The imports are inside the
  functions to avoid an import cycle.
- **`customers` has a different shape from every other module.** It has a
  domain layer (`domain.py`), an abstract repository (`repository.py`), one
  SQL implementation (`sql_repository.py`), a factory that picks the
  implementation by name (`factory.py`, only `"sql"` exists) and mappers
  between schemas, domain objects and records (`mappers.py`). Its service
  returns plain `Customer` dataclasses, not ORM objects, so changing an
  attribute on one does not change the database.
- **`scheduling/rules.py` is pure.** All 1,300 lines of scheduling rules
  (working hours, regional public holidays, travel, skills and certificates,
  rest, lunch, slot scoring) work on plain dataclasses and never touch the
  database. `scheduling/service.py` loads rows, builds those dataclasses and
  applies the result. It is the easiest part of the system to test in
  isolation.
- **`notifications` has no router and no tables.** It is the email and SMS
  clients, the message wording, and the handlers the worker calls.
- **`app/tables.py`** imports every module's models so that
  `Base.metadata` knows the whole schema. Migrations, scripts and tests rely
  on it; a new models file must be added there.

## 6. The main flow: quote to payment

```mermaid
flowchart LR
    Q["Quote<br/>quotes"] -->|"accept_quote<br/>creates the job"| J["Job<br/>jobs"]
    J -->|"assign"| A["Appointment<br/>scheduling"]
    P["Part<br/>parts"] -->|"use_on_job adds<br/>a line item"| J
    J -->|"create_invoice_from_job<br/>copies line items"| I["Invoice<br/>invoicing"]
    I -->|"charge, link,<br/>manual payment"| Pay["Payment<br/>payments"]
    I -->|"export_invoice"| X["Xero / QuickBooks<br/>integrations"]
```

A job does not need a quote, and an invoice does not need a job
(`create_invoice`).

### Job status

`jobs.status` is written by four modules. The diagram labels each transition
with the function that makes it.

```mermaid
stateDiagram-v2
    [*] --> open: jobs.create_job / create_job_from_quote
    open --> scheduled: scheduling.assign
    scheduled --> open: scheduling.cancel_appointment (no visits left)
    open --> in_progress: jobs.start_job / scheduling.start_appointment
    scheduled --> in_progress: jobs.start_job / scheduling.start_appointment
    in_progress --> completed: jobs.complete_job
    in_progress --> complete: scheduling.finish_appointment (last visit)
    completed --> invoiced: invoicing.create_invoice_from_job
    invoiced --> completed: invoicing.void_invoice
    invoiced --> paid: invoicing.apply_payment (invoice fully paid)
    paid --> invoiced: payments.webhooks (card refund)
    open --> cancelled: jobs.cancel_job
    scheduled --> cancelled: jobs.cancel_job
    completed --> open: jobs.reopen_job
    cancelled --> open: jobs.reopen_job
```

`complete` and `completed` are two different strings. Finishing the last
appointment writes `complete`; everything else, including the reports, uses
`completed`. See section 15.

`jobs.complete_job` accepts any status that is not already completed,
invoiced, paid or cancelled, so a job can also be completed straight from
`open` or `scheduled`. `cancel_job` accepts anything except invoiced and paid.

### Invoice status

```mermaid
stateDiagram-v2
    [*] --> draft: create_invoice / create_invoice_from_job
    draft --> sent: send_invoice (queues the invoice email)
    sent --> partially_paid: apply_payment
    sent --> paid: apply_payment
    partially_paid --> paid: apply_payment
    paid --> partially_paid: apply_refund
    paid --> sent: apply_refund
    partially_paid --> sent: apply_refund
    draft --> void: void_invoice
    sent --> void: void_invoice (nothing paid)
```

Only a draft can be edited (`replace_lines`). An invoice with money against it
cannot be voided until it is refunded. `totals.status_for` derives the status
from `total_cents` and `paid_cents`.

Other statuses, for reference:

| Record | Statuses |
|---|---|
| Quote | `draft`, `sent`, `accepted`, `declined`, `expired` |
| Appointment | `booked`, `in_progress`, `finished`, `cancelled` |
| Payment | `pending`, `succeeded`, `failed`, `partially_refunded`, `refunded` |
| Outbox message | `pending`, `sent`, `failed` |

## 7. Money

- All amounts are integers in minor units (pence), in columns named
  `*_cents`. Rates are basis points (`2000` is 20%). Rounding is half-up, in
  `app/core/money.py`.
- Quantities on quote, job and invoice lines are `Float` columns. They are
  converted through `Decimal(str(value))` before any arithmetic.
- Human-readable references (`J-000123`, `INV-00042`) come from per-business
  counters in the `sequences` table, read with `SELECT ... FOR UPDATE`
  (`app/core/sequences.py`). Invoice numbers are meant to run without gaps.

**There are two totals calculations, and they are not the same.**

| | Quotes and jobs | Invoices |
|---|---|---|
| Code | `app/jobs/pricing.py` | `app/invoicing/totals.py` |
| Rounding | each line's discount and tax rounded to whole pence, then summed | carried at full precision, rounded once at the end |
| Order | discount first, then tax on the discounted amount | tax on the taxable lines, then discount off the amount including tax |

An invoice raised from a job copies the job's lines, discount rate and tax
rate, then totals them its own way. Before rounding the two grand totals are
equal, so in practice they agree or differ by pence. The `tax_cents` and
`discount_cents` figures differ whenever there is a discount, because the
invoice calculates tax on the undiscounted amount. Reports mix the two:
revenue reports read job totals, aged debtors and payments read invoice
totals. Whether this difference is intended is not recorded anywhere; see
section 16.

## 8. Payments

There are three ways an invoice is paid, all in `app/payments/service.py`:

| Way | What happens |
|---|---|
| Card charge (`charge_invoice`) | Calls Paystream synchronously. On success, records a `succeeded` payment. A declined card records a `failed` payment and returns a 422. |
| Payment link (`create_payment_link`) | Creates a hosted checkout session at Paystream and records a `pending` payment. The payment is confirmed later by webhook. |
| Manual (`record_manual_payment`) | Cash, cheque or bank transfer. Recorded as `succeeded` straight away. |

```mermaid
sequenceDiagram
    participant U as Office user
    participant W as web (payments)
    participant P as Paystream
    participant I as invoicing
    participant DB as PostgreSQL
    participant K as worker

    Note over U,K: Payment link, the path with the most steps

    U->>W: POST /api/invoices/{id}/payment-link
    W->>P: create checkout session
    P-->>W: session id, url
    W->>DB: Payment(status=pending, provider_session_id) - COMMIT
    W-->>U: url to send to the customer

    Note over P: customer pays on the hosted page

    P->>W: POST /api/webhooks/payments (charge.succeeded, signed)
    W->>W: verify Paystream-Signature (HMAC, 5 minute window)
    W->>DB: find Payment by charge id, then session id
    W->>DB: Payment succeeded + receipt in outbox + audit - COMMIT
    W->>I: apply_payment(invoice, amount)
    I->>DB: invoice paid_cents and status, job status paid - COMMIT
    K->>DB: claim the receipt message, send it through the mail relay
```

Things to keep in mind when changing this code:

- **The payment and the invoice balance are committed separately.** In all
  three paths the payment row is committed first and
  `invoicing_service.apply_payment` commits the invoice afterwards. If the
  process stops between the two, the payment exists and the invoice does not
  show it. Refunds have the same shape.
- **The card is charged before anything is written.** `charge_invoice` calls
  Paystream and only then inserts the payment row. No idempotency key is sent
  with the charge.
- **Webhook handling.** `charge.succeeded` and `charge.failed` only act on a
  `pending` payment, so a repeated delivery is ignored. `charge.refunded` has
  no such guard: it adds the refund amount each time it is received. Webhook
  event ids are not stored.
- **Card refunds are two-step.** `request_refund` asks Paystream and records
  `refund_requested_cents`; `refunded_cents` and the invoice only change when
  the `charge.refunded` webhook arrives. Manual-payment refunds take effect
  immediately.
- **Payments reach into jobs.** `invoicing.apply_payment` sets the job to
  `paid`, and the refund webhook sets it back to `invoiced`. A refund of a
  manual payment does not move the job back.

## 9. The outbox and the worker

Side effects that leave the system by email or SMS are meant to be written to
`outbox_messages` in the same transaction as the change that causes them, and
sent later by the worker (ADR 0002). The message exists exactly when the
change was committed.

```mermaid
sequenceDiagram
    participant S as service (web)
    participant DB as PostgreSQL
    participant W as worker
    participant N as notifications/service.py
    participant M as Mail relay

    S->>DB: change + outbox.enqueue(kind, payload)
    S->>DB: COMMIT
    loop every 5 s, or immediately if the last batch was full
        W->>DB: SELECT pending, due ... LIMIT 20 FOR UPDATE SKIP LOCKED
        loop each message
            W->>N: deliver(kind, payload)
            N->>M: send
            alt delivered
                W->>W: mark_sent
            else any exception
                W->>W: mark_failed: attempts+1, retry later
            end
        end
        W->>DB: COMMIT (whole batch)
    end
```

- **Kinds.** `notifications/service.py` has a `HANDLERS` dictionary from
  `kind` to a function. Today there are two: `invoice_email` and
  `payment_receipt`. A message with a kind that has no handler raises and is
  retried until it fails.
- **Retries.** After a failure the message waits
  `OUTBOX_RETRY_BASE_SECONDS * 2^(attempts-1)`: 30 s, 1 min, 2 min, 4 min,
  8 min. On the sixth failure (`OUTBOX_MAX_ATTEMPTS`) it is marked `failed`
  and never tried again. The last error is kept in `last_error`.
- **At-least-once.** The batch is committed once at the end. If the worker
  dies part-way through a batch, messages it had already delivered are still
  `pending` and are sent again.
- **Payloads are self-contained.** The handler gets only the stored JSON, so
  everything the message needs (names, amounts, the rendered invoice text) is
  put in the payload at enqueue time.
- **More than one worker is safe** because rows are claimed with
  `FOR UPDATE SKIP LOCKED`.

To add a new message: wording in `notifications/templates.py`, a handler in
`notifications/service.py`, and `outbox.enqueue(...)` at the call site, before
the commit.

Not every message goes this way yet. Appointment texts, the welcome email and
the job-completed email are sent directly from the request; see section 15.

## 10. Accounting integrations

A business connects one accounting package at a time
(`accounting_connections`, one active row per business). The connection holds
the provider's organisation id and the access token.

```mermaid
sequenceDiagram
    participant U as Office user
    participant G as integrations/service.py
    participant E as export.py
    participant A as Xero or QuickBooks
    participant I as invoicing
    participant DB as PostgreSQL

    U->>G: POST /api/accounting/exports/invoices/{id}
    G->>I: get_invoice (must be sent, not already exported)
    G->>E: push_contact(customer)
    E->>A: upsert contact
    G->>E: build_invoice_payload, push_invoice
    E->>A: create invoice
    A-->>E: remote invoice id
    G->>DB: accounting_exports row (exported or failed) + audit - COMMIT
    G->>I: mark_exported(external_id, external_status) - COMMIT

    Note over A: later, the invoice changes in the accounting package

    A->>G: POST /api/webhooks/accounting/{provider} (signed)
    G->>G: verify signature, reduce to (organisation id, invoice id)
    G->>DB: find the connection by organisation id, then the invoice
    G->>E: fetch_invoice
    E->>A: read invoice
    G->>I: set_external_status
```

- **Export is synchronous**, inside the request. It does not use the outbox.
  `POST /api/accounting/exports` pushes up to 100 unexported invoices one
  after another in a single request.
- **Every attempt is recorded** in `accounting_exports`, successful or failed.
- **Fieldwork's invoice status is never changed by the accounting package.**
  The webhook and `sync_status` only update `invoices.external_status`, a
  display label. `GET /api/reports/accounting` lists invoices where the two
  disagree.
- **Token refresh is not implemented.** `refresh_token` and
  `token_expires_at` are stored on the connection and nothing reads them.

### Where provider-specific code lives

There is no provider interface. Each place that differs by provider is an
`if provider == "xero" ... elif provider == "quickbooks"` branch. Adding Sage
means visiting every one of these:

| File | What branches on the provider |
|---|---|
| `app/integrations/<name>_client.py` | one HTTP client class per provider (new file) |
| `app/integrations/export.py` | `_client`, `build_contact_payload`, `build_invoice_payload`, `push_contact`, `push_invoice`, `fetch_invoice` |
| `app/integrations/status_map.py` | `to_local_status`, `to_remote_status`, `describe_remote` |
| `app/integrations/webhooks.py` | `verify` (signature scheme), `invoice_events` (payload shape) |
| `app/integrations/schemas.py` | the `Provider` type accepted when connecting |
| `app/invoicing/service.py` | `mark_exported` builds the link to the invoice in the provider's UI |
| `app/reports/queries.py` | `accounting_mismatches` lists each provider's settled and unsettled statuses |
| `app/core/config.py`, `.env.example` | API URL and webhook secret per provider |

The last three are outside the `integrations` module, so they are easy to
miss.

## 11. Search, reports, attachments, audit

**Search.** `search_documents` is a derived table: one small row per
customer, job, quote and invoice. `search.reindex_business` rebuilds a
business's rows from the owning modules' list functions and deletes rows whose
record has gone. It runs for every business every 15 minutes and on demand
(`POST /api/search/reindex`). Nothing updates the index when a record changes,
so search results can be up to 15 minutes behind. Searching is `ILIKE` over
title, body and reference; a typed reference such as `J-000123` is matched
exactly first.

**Reports.** `reports/queries.py` is hand-written read-only SQL across any
module's tables, which ADR 0001 allows for this one file. `reports/service.py`
shapes the rows (periods, month buckets, ageing bands, CSV). Because the SQL
names other modules' columns and status strings directly, a change to a
table or a status value in any module can break a report without any import
changing.

**Attachments.** Files are attached to a customer, job, quote or invoice.
Metadata is in the `attachments` table; contents are files on the volume
under `<business_id>/<uuid>/<filename>` (`attachments/storage.py`). The file
is written before the row is committed and deleted after the row's deletion is
committed. Allowed types and the size limit (15 MB) are in `storage.py`.

**Audit.** `audit_service.record(...)` adds an entry to the caller's
transaction and does not commit, so an entry exists exactly when the change
it describes was committed. Most write paths call it; `customers` and some
`parts` and `payments` paths do not. Owners and office staff read the trail
through the `audit` router.

## 12. Data model

The main tables and how they relate. Every table here also has a
`business_id` referencing `businesses`; those lines are left out. Columns
shown are the ones that explain the relationships.

```mermaid
erDiagram
    businesses ||--o{ users : has
    users ||--o{ auth_tokens : holds
    businesses ||--o{ customers : serves

    customers ||--o{ quotes : receives
    quotes ||--o{ quote_lines : has
    quotes |o--o| jobs : "becomes (quote.job_id, job.quote_id)"

    customers ||--o{ jobs : "has work done"
    jobs ||--o{ job_line_items : has
    jobs ||--o{ job_notes : has
    jobs ||--o{ appointments : "is visited in"
    crew_members ||--o{ appointments : attends
    crew_members ||--o{ crew_skills : holds
    crew_members ||--o{ crew_time_off : takes

    parts ||--o{ stock_movements : "moves in"
    jobs |o--o{ stock_movements : "uses (job_id)"
    parts |o--o{ job_line_items : "billed as (part_id)"

    customers ||--o{ invoices : "is billed by"
    jobs |o--o{ invoices : "is billed by (job_id)"
    invoices ||--o{ invoice_lines : has
    invoices ||--o{ payments : "is paid by"

    businesses ||--o{ accounting_connections : "connects (one active)"
    accounting_connections ||--o{ accounting_exports : records
```

Tables that stand apart from that picture:

| Table | Owner | Purpose |
|---|---|---|
| `outbox_messages` | `core/outbox.py` | queued emails, delivered by the worker |
| `sequences` | `core/sequences.py` | per-business counters for references |
| `search_documents` | `search` | derived search index |
| `attachments` | `attachments` | file metadata; `owner_kind` + `owner_id` point at the record |
| `audit_entries` | `audit` | who did what; `entity` + `entity_id` point at the record |

Conventions in the schema:

- Foreign keys between modules are plain columns, never ORM relationships.
  ORM relationships exist only inside a module (invoice to its lines, job to
  its line items, quote to its lines).
- Some cross-module references are plain integers with no foreign key
  (`jobs.quote_id`, `job_line_items.part_id`, `attachments.owner_id`).
- Timestamps are naive UTC (`app/core/clock.py`).
- An invoice records its accounting-package counterpart on itself
  (`external_provider`, `external_id`, `external_status`, `external_url`).

Migrations are Alembic revisions `0001` to `0007` in `migrations/versions/`.

## 13. Configuration

The rule is that settings are read from `app.core.config.settings`, a
pydantic-settings object that reads the environment and a local `.env` file.

Several values are read straight from `os.environ` instead:

| Value | Read in |
|---|---|
| `SMS_API_URL`, `SMS_API_KEY`, `SMS_SENDER` | `app/notifications/sms.py` |
| `PAYMENTS_API_URL`, `PAYMENTS_API_KEY` | `app/payments/provider.py` |
| `ATTACHMENTS_DIR`, `MAX_ATTACHMENT_BYTES` | `app/attachments/storage.py` |
| `DATABASE_URL`, `OUTBOX_POLL_SECONDS`, `OUTBOX_BATCH_SIZE` | `worker/outbox_worker.py` |

This has a practical consequence for local development. pydantic-settings
reads `.env` but does not put its values into the process environment, so
when you run the processes directly (not through Docker Compose, which passes
`.env` as real environment variables) those values are not picked up from
`.env`:

- The worker falls back to its own default database,
  `.../fieldwork_dev`, while the web process uses `.../fieldwork` from
  `.env`. The worker then polls a different database from the one the web
  process writes to. Export `DATABASE_URL` in the shell before starting it.
- Attachments go to `/var/lib/fieldwork/attachments`, not `./var/attachments`.
- The SMS and payments API keys are empty.

## 14. Tests

`pytest` runs everything against in-memory SQLite with no network.

- `tests/conftest.py` replaces `requests.get` and `requests.post` with the
  `outbound` recorder. Script a reply with `outbound.respond(...)`; inspect
  what was sent with `outbound.emails`, `outbound.texts` and
  `outbound.sent(...)`.
- The `account` and `other_account` fixtures are two registered businesses,
  for tenancy tests. `client` is a FastAPI test client signed in as `account`.
- `tests/helpers.py` has builders for customers, jobs and so on.
- `tests/test_outbox_worker.py` drives `process_batch` directly.

SQLite is not PostgreSQL: `FOR UPDATE` and `SKIP LOCKED` do nothing there, so
the locking in the outbox and the sequences is not exercised by the tests.

## 15. Where the code departs from the rules

The README and the ADRs state rules. The boundaries are "held by review, not
by the runtime" (ADR 0001), and the code has drifted from them in the places
below. This list is what turned up while reading the code to write this
document. It is not the result of an audit, so there may be more.

Knowing these matters for two reasons: you will meet them and wonder whether
they are the pattern to copy (they are not), and the first two touch the
thing the README ranks second in importance.

### Tenancy

| Where | What |
|---|---|
| `app/reports/queries.py:193-213` (`parts_usage`) | The per-part query has no `business_id` filter and does not take the parameter. `GET /api/reports/parts` returns the most-used parts across all businesses, with their SKUs, names, costs and prices. The summary query just above it is filtered correctly. |
| `app/search/service.py:167` (`search`) | The exact-reference lookup filters on `reference` only. References are numbered per business, so searching for `J-000123` returns that job's search document (title and body text) from every business that has one. |

### SQL built from request input

| Where | What |
|---|---|
| `app/reports/router.py:47` and `app/reports/queries.py:49` | The `sort` query parameter of `GET /api/reports/revenue/customers` is put into the `ORDER BY` clause as text, without being checked against a list of columns. |

### Side effects outside the outbox (ADR 0002)

| Where | What |
|---|---|
| `app/scheduling/service.py:291`, `:352`, `:403` | Appointment booked, rescheduled and cancelled texts are sent with `sms.send_sms` inside the request, before the commit. |
| `app/jobs/service.py:301` | The job-completed email is sent with `email.send_email` inside the request, before the commit. |
| `app/customers/service.py:50` | The welcome email is sent inside the request, before the commit. |

In each case a gateway error fails the request and rolls back the change, and
a commit that fails after the send leaves a message sent for a change that did
not happen. `sms.send_sms` also has no timeout on its HTTP call.

### Module boundaries (ADR 0001)

| Where | What |
|---|---|
| `app/invoicing/service.py:19` | Imports `Job` and `JobLineItem`, queries them directly and writes `job.status` (`invoiced`, `completed`, `paid`). |
| `app/payments/webhooks.py:20` | Imports `Job` and writes `job.status` after a refund. |
| `app/scheduling/service.py:270`, `:334`, `:383-386`, `:420-422`, `:457-460` | Gets the job through `jobs_service.get_job`, then sets `status`, `scheduled_start`, `started_at` and `completed_at` on it directly. |
| `app/scheduling/service.py:457` | A consequence of the above: finishing the last appointment sets the job's status to `complete`. Every other part of the code uses `completed`. A job finished this way is missing from the revenue and unbilled-work reports, which select on `completed`, and `jobs.reopen_job` refuses it. It can still be invoiced, because invoicing checks `completed_at`. |

### Configuration

Covered in section 13: SMS, payments, attachments and worker settings are read
from `os.environ`, not `settings`.

## 16. What the repository does not tell you

These came up while writing this document and cannot be answered from the
code. Someone who has been on call should fill them in.

- **Where the scheduled scripts run.** The README says every 15 minutes and
  nightly, and the scripts' docstrings say "from cron", but no crontab or
  scheduler definition is in the repository.
- **How production is deployed.** There is a Dockerfile and a Compose file.
  What runs the containers, what terminates TLS, how the release step runs
  migrations, and how backups of the database and the attachments volume are
  taken are not described.
- **Who watches failed outbox messages.** A message that fails six times is
  marked `failed` and left. Nothing in the repository reports on them.
- **Whether the two totals calculations are meant to differ** (section 7),
  and which one is authoritative for tax reporting.
- **How accounting access tokens are obtained and renewed.** The API accepts
  a token when a connection is created; the OAuth flow that produces it, and
  what happens when it expires, are outside this repository. The tokens are
  stored as plain text columns.
- **The client applications.** This repository is the API only. Emails link
  to `PUBLIC_BASE_URL/pay/<invoice number>`, which is not served from here.
