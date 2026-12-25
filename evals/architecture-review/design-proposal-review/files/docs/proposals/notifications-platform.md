# Proposal: Notifications Platform v2

Status: draft for review
Author: Dariusz
Reviewers: engineering

## Problem

Reminders are sent by a management command, `send_reminders`, that runs every
five minutes. It selects appointments that are due a reminder, renders the
message and calls the SMS or email provider for each one in a loop.

Three things hurt:

1. **Duplicate SMS.** When the SMS provider is slow, a run takes longer than
   five minutes and the next run starts while the first is still going. Both
   pick up the same appointments. Patients get the same text twice and we pay
   for both. This happened on eleven days last quarter.
2. **No delivery status.** We record that we called the provider, not whether
   the message arrived. Clinics ask us whether a patient was reminded and we
   cannot tell them.
3. **One provider per channel.** Our SMS provider had two long outages this
   year. Sales have also been asked for WhatsApp reminders by larger clinic
   groups. Adding a provider today means editing the command.

## Goals

- No duplicate reminders.
- Delivery status visible to clinics for every message.
- A second SMS provider, and room for new channels.
- Scale to 10 million notifications a day.

## Proposed architecture

Notifications move out of the Django application into a platform of five
services on Kubernetes, connected by Kafka.

### Services

1. **Ingest API.** Accepts "notify" requests from the Django application over
   gRPC and writes them to the `notifications.requested` topic. A GraphQL
   gateway in front of it serves the clinic-facing delivery status screens.
2. **Template service.** Owns message templates. Templates are stored with a
   version number, and a notification records the version it was rendered
   from, so a clinic can see exactly what a patient was sent.
3. **Scheduler.** Holds notifications until their send time. Scheduled
   notifications are rows in a table with a `send_at` column; the scheduler
   polls for rows that are due and publishes them to `notifications.due`.
4. **Channel dispatchers.** One deployment per channel (SMS, email, later
   WhatsApp). Each consumes `notifications.due`, and sends through a provider
   adapter. Adapters implement one interface, `send(message) -> provider_id`,
   so a second SMS provider is a new adapter and a routing rule.
5. **Delivery tracker.** Receives provider webhooks, matches them to the
   notification by provider id and records delivered, failed or bounced.

### Data

- Notification requests, schedule and templates: PostgreSQL, a new database
  owned by the platform.
- Delivery log: Cassandra, because the log is append-only and will be the
  largest table by far at the target volume.
- Contact preferences (which channels a patient accepts, and opt-outs) stay
  in the Django database, where patients and clinics edit them. Each
  dispatcher keeps its own copy, refreshed from an export every night, so
  that sending does not depend on the Django application being up.

### Delivery guarantees

Kafka gives us exactly-once processing between services when producers are
idempotent and consumers commit offsets transactionally, so a notification is
processed once by each stage. This removes the duplicate problem.

### Rollout

1. Build the platform (estimated one quarter, three engineers).
2. Load-test to the target volume.
3. Cut over: on a chosen date the Django application stops running
   `send_reminders` and starts calling the Ingest API for all clinics.
4. Delete the old command.

## Alternatives considered

- **Keep the command and add a lock.** Stops overlapping runs but does not
  give delivery status or a second provider.
- **A hosted notifications product.** Per-message pricing is higher than our
  provider contracts, and patient data would pass through another processor.

## Open questions

- Which Kafka offering to use.
- Whether the GraphQL gateway should also serve the mobile app.
