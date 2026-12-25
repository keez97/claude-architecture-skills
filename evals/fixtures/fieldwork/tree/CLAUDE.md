# Working in this repository

Fieldwork is a FastAPI + SQLAlchemy 2 modular monolith for trade businesses.
Read `README.md` for the overview and `docs/adr/` for the decisions.

## Conventions

- **Module boundaries.** A module is a directory under `app/`. Call another
  module only through its `service.py`; never import its models or query its
  tables. The exceptions are `app/core` (shared by everyone),
  `app/auth/dependencies.py` (imported by every router) and
  `app/reports/queries.py` (read-only SQL across tables). See ADR 0001.
- **Side effects.** Email and SMS go through the outbox: call
  `outbox.enqueue(...)` in the same transaction as the change, and add a
  handler in `app/notifications/service.py`. Request code does not call the
  email or SMS clients. See ADR 0002.
- **Tenancy.** Every table has `business_id`. Service functions take
  `business_id` as their second argument and every query filters on it.
  See ADR 0003.
- **Configuration.** Read settings from `app.core.config.settings`. Add new
  settings to `Settings` and to `.env.example`.
- **Money.** Integer pence, basis points for rates, `app/core/money.py` for
  rounding. No floats for money.
- **Transactions.** Service functions commit. Helpers that say "the caller
  commits" in their docstring only flush.
- **Errors.** Raise the exceptions in `app/core/errors.py`; they become JSON
  responses.

## Commands

```bash
pip install -r requirements-dev.txt   # once
pytest                                # all tests (SQLite, no network)
pytest tests/test_invoicing.py -k due # one file / one test
ruff check .                          # lint
alembic upgrade head                  # apply migrations locally
```

## Adding things

- A new endpoint: schema in `schemas.py`, behaviour in `service.py`, a thin
  function in `router.py`. Routers hold no logic.
- A new table: model in the module's `models.py`, import it in
  `app/tables.py`, then an Alembic revision.
- A new message to a customer: wording in `app/notifications/templates.py`,
  a handler in `app/notifications/service.py`, `outbox.enqueue` at the call
  site.

## Tests

Use the builders in `tests/helpers.py`. The `outbound` recorder in
`tests/conftest.py` stands in for every third-party API; use
`outbound.respond(...)` to script a reply and `outbound.emails` /
`outbound.texts` to see what was sent.
