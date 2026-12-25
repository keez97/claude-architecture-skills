# ADR 0002: A database outbox instead of Celery

Status: accepted

## Context

We used Celery with a Redis broker for work that should not hold up a
request: sending email and SMS, mostly. It caused us two outages.

- Redis was restarted during a host upgrade and the queued tasks were lost.
  A morning's invoice emails never went out and nobody knew until customers
  rang.
- A deploy left the Celery workers on old code. Tasks failed on a changed
  signature, were retried until they were dropped, and the appointment
  reminders for two days were lost with them.

Both times the change the task belonged to had been committed, and the task
was simply gone. Beyond the outages, the broker, the worker pool, its
monitoring and its upgrade path were a second system to operate, and there
are three of us.

Our volume is small: a few thousand messages a day.

## Decision

Celery and Redis are removed.

Side effects (email, SMS) go through a database outbox.

- The code that makes a change writes a row to `outbox_messages` in the same
  transaction, with a `kind` and a JSON payload (`app/core/outbox.py`).
- A single worker process polls the table, delivers each pending message
  through `app/notifications/service.py`, and marks it sent. Failures are
  retried with backoff and marked failed after a fixed number of attempts
  (`worker/outbox_worker.py`).
- Request code does not call the email or SMS clients itself.

## Consequences

- A message exists exactly when its change was committed. Nothing is lost on
  a restart, because the queue is the database we already back up.
- Delivery is at-least-once and a few seconds behind the request. Both are
  fine for email and SMS.
- One polling worker is enough at our volume, and adding a second is safe:
  rows are claimed with `FOR UPDATE SKIP LOCKED`.
- No broker to run. The only moving part is a loop over a table.
- If we ever need high-throughput background work, this decision should be
  revisited; polling a table is not a general task queue.
