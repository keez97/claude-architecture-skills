# ADR 0001: A modular monolith with one database

Status: accepted

## Context

Fieldwork covers quoting, scheduling, stock, invoicing and payments for small
trade businesses. These areas are closely related: a quote becomes a job, a
job is scheduled, uses parts and is invoiced, an invoice is paid. Three
engineers build and run all of it.

We want the areas to stay understandable on their own, so that someone
changing invoicing does not need to hold scheduling in their head. We do not
want to run, deploy and monitor several services to get that.

## Decision

Fieldwork is one deployable application with one PostgreSQL database.

Inside it, the code is divided into modules, one directory each under `app/`.
A module owns its tables and everything about them.

1. **Modules call each other only through the other module's `service.py`.**
   A module's models, queries and helpers are private to it; its
   `schemas.py` describes what its service accepts and returns. If module A
   needs something from module B, B's `service.py` gets a function for it.
2. **All writes go through the owning module's service.** No module inserts,
   updates or deletes rows in another module's tables, or changes fields on
   another module's records.
3. **Reporting may read across module tables.** `app/reports/queries.py`
   may query any table directly with read-only SQL. Reports are joins and
   aggregates across the whole business; pushing them through services would
   mean loading rows into Python to add them up. Reports never write.
4. Shared plumbing lives in `app/core`. `app/auth/dependencies.py` is the one
   non-service file every router imports, for the signed-in user and their
   business.

Foreign keys between modules' tables are allowed and wanted; they are plain
columns, not ORM relationships across modules.

## Consequences

- One thing to deploy, one database to back up, transactions across modules
  when we need them.
- A module boundary is a convention held by review, not by the runtime.
- If a module ever needs to become its own service, its `service.py` is
  already its interface.
- We accept that the single database is shared by all modules. Splitting it
  would buy nothing at our size and cost us cross-module transactions.
