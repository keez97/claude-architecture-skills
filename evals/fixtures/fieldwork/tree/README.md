# Fieldwork

Job management for small trade businesses: plumbers, heating engineers,
electricians. A business uses Fieldwork to quote for work, book crew onto
jobs, keep track of parts, raise invoices, take payment and push the invoices
to its accounting package.

## Where we are

- About 200 businesses use Fieldwork, booking around 3,000 jobs a week
  between them. Most have between two and fifteen people on the tools.
- The engineering team is three people. Whoever is on call looks after
  production.
- Production is one web container and one worker container in front of a
  single PostgreSQL database. Attachments live on a mounted volume.

## What matters most

1. **Invoices and payments must be correct.** Our customers' customers are
   charged real money through us. A mistake in a total or a payment costs a
   small business more than any other mistake we can make.
2. **One business must never see another's data.** Every business shares the
   same database (see ADR 0003); nothing belonging to one may reach another.
3. **Accounting integrations keep coming.** Xero and QuickBooks are live and
   customers ask for more: Sage is next, FreeAgent after that. Adding one
   should be routine work.

## How the code is organised

Fieldwork is a modular monolith (ADR 0001). Each directory under `app/` is a
module with the same shape:

```
app/<module>/
  models.py     SQLAlchemy tables owned by the module
  schemas.py    request and response shapes
  service.py    the module's behaviour, and its interface to other modules
  router.py     HTTP endpoints
```

| Module          | What it owns                                                    |
|-----------------|-----------------------------------------------------------------|
| `core`          | settings, database session, outbox, money, errors, pagination   |
| `accounts`      | businesses (the tenants) and their settings                      |
| `auth`          | users, passwords, bearer tokens, the request dependencies        |
| `customers`     | the people and organisations a business works for                |
| `crews`         | crew members, skills and certificates, time off                  |
| `quotes`        | priced offers of work                                            |
| `jobs`          | jobs, their line items and notes; estimate pricing               |
| `scheduling`    | appointments and the scheduling rules                            |
| `parts`         | parts catalogue and stock                                        |
| `invoicing`     | invoices, numbering, totals                                      |
| `payments`      | card charges, payment links, manual payments, provider webhooks |
| `notifications` | email and SMS clients, message wording, outbox delivery         |
| `integrations`  | accounting packages (Xero, QuickBooks)                           |
| `reports`       | read-only reporting queries                                      |
| `search`        | search index over customers, jobs, quotes and invoices          |
| `attachments`   | files attached to records                                        |
| `audit`         | who did what                                                     |

`worker/` holds the outbox worker and `scripts/` the scheduled and one-off
scripts. Decisions that shaped the code are in `docs/adr/`.

## Conventions

- Modules call each other only through the other module's `service.py`.
  Reporting may read any table with read-only SQL (ADR 0001).
- Email and SMS are side effects: they go through the outbox and are sent by
  the worker (ADR 0002).
- Every table has a `business_id` and every query filters on it (ADR 0003).
- Settings come from `app.core.config.settings`.
- Money is integer minor units (pence); rates are basis points.
- Endpoints are ordinary synchronous functions. At our volume PostgreSQL
  answers every request directly and there is no cache to keep in step.

## Running it

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env

docker compose up -d db
alembic upgrade head
python -m scripts.seed_demo          # optional: a demo business to sign in to

uvicorn app.main:app --reload        # web, http://localhost:8000/api/docs
python -m worker.outbox_worker       # worker
```

`docker compose up` runs the database, web and worker together.

## Tests

```bash
pytest
```

Tests run against in-memory SQLite and never touch the network: every
third-party API is replaced by the recorder in `tests/conftest.py`.

## Scheduled work

| What                         | How                                 | When             |
|------------------------------|-------------------------------------|------------------|
| Deliver outbox messages      | `python -m worker.outbox_worker`    | always running   |
| Rebuild the search index     | `python -m scripts.reindex_search`  | every 15 minutes |
| Expire quotes past validity  | `python -m scripts.expire_quotes`   | nightly          |

## Schema changes

Migrations are Alembic revisions in `migrations/versions/`. Create one with
`alembic revision --autogenerate -m "what changed"`, read it, and apply it
with `alembic upgrade head`. Production migrations run as a release step
before the new containers start.

## Third parties

| For                 | Service                         | Client                                  |
|---------------------|---------------------------------|-----------------------------------------|
| Email               | transactional mail relay        | `app/notifications/email.py`            |
| SMS                 | SMS gateway                     | `app/notifications/sms.py`              |
| Card payments       | Paystream                       | `app/payments/provider.py`              |
| Accounting          | Xero                            | `app/integrations/xero_client.py`       |
| Accounting          | QuickBooks Online               | `app/integrations/quickbooks_client.py` |

Configuration for each is listed in `.env.example`.
