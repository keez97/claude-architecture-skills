# ADR 0003: Tenancy by `business_id` in a shared database

Status: accepted

## Context

Every business that uses Fieldwork is a tenant. Their customers, jobs,
invoices and payments must be invisible to every other business. We expect
hundreds of tenants, each small.

We considered a database per business and a PostgreSQL schema per business.
Both multiply migrations, connections and backups by the number of tenants,
which is more operations work than three people should take on for tenants
of this size.

## Decision

All businesses share one database and one set of tables.

- Every table carries a `business_id` column that references `businesses.id`
  (the `businesses` table itself is the only exception).
- Every query filters on `business_id`.
- Service functions take `business_id` as their second argument, after the
  session. Routers get it from the signed-in user through
  `app/auth/dependencies.py` and pass it down; it never comes from the
  request body or the URL.
- Child tables (line items, skills, notes) carry `business_id` as well as
  the parent's id, so a query on a child table is filtered the same way as
  any other.

Lookups that happen before the business is known are the only queries
without the filter: signing in by email, resolving a bearer token, and
matching a third-party webhook to our record by the provider's id. Each of
these yields the `business_id` used for everything after it.

## Consequences

- One schema to migrate and one database to back up, whatever the number of
  businesses.
- A request for a record in another business gets a 404, the same as a
  record that does not exist.
- Human-readable references (`J-000123`, `INV-00042`) are numbered per
  business, so the same reference exists in many businesses.
