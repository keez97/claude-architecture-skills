# Review: Notifications Platform v2

## Verdict

**Don't sign off on this version.** I'd say no to the five-service platform and yes to a smaller version that fixes the same three problems inside the Django application.

The problems are real and well evidenced. But the mechanism the proposal relies on to stop duplicates doesn't stop them, the design adds two new ways to send a patient a wrong message, and it is sized for 250 times today's volume.

## Findings

**1. The duplicate fix doesn't cover the step where duplicates happen (confidence: high).**
- **What the document says:** Kafka's exactly-once processing "removes the duplicate problem".
- **What goes wrong:** That guarantee covers reading from and writing to Kafka topics, not a call to an SMS provider. A dispatcher that crashes or times out after the provider accepted the message, but before the offset commits, sends it again.
- **Two more gaps:**
  - The scheduler polls a PostgreSQL table and publishes to Kafka, which is today's bug again if two scheduler instances run or a poll overlaps.
  - The adapter interface `send(message) -> provider_id` cannot express "timed out, unknown", so failing over to the second provider after a timeout sends twice.
- **What to do instead:** One notification row per appointment, reminder type and channel, with a unique constraint, claimed before the provider call. Treat an ambiguous timeout as "unknown" and resolve it from the provider's status, not by resending.

**2. Patients can be texted after opting out, or about a cancelled appointment (confidence: high on the mechanism, medium on the consequence).**
- **Opt-outs:** Dispatchers work from a copy of contact preferences refreshed nightly, so an opt-out can be ignored for up to a day. The consequence depends on your opt-out rules, which I haven't seen.
- **Cancellations:** Notifications are handed to the scheduler ahead of time, and the document describes no way to cancel or reschedule one. Today's command avoids both problems by selecting due appointments at send time.
- **The stated reason is weak:** The copy exists so sending survives Django being down. But Django is the product, so that independence buys little.
- **What to do instead:** Read preferences and appointment status from their owner at send time.

**3. The design is sized for a load nothing supports, and the team has to run it (confidence: high on the numbers, medium on the judgement).**
- **Volume:** The README says 40,000 reminders a day; the goal is 10 million. Even if every reminder went out in a two-hour morning peak, that is under six a second, which one PostgreSQL database handles comfortably.
- **Growth implied:** At today's rate per clinic, 10 million a day means roughly 275,000 clinics against 1,100 now.
- **Operating cost:** The proposal adds Kubernetes, Kafka, Cassandra, gRPC, GraphQL and a second PostgreSQL database. The team is five engineers with no operations role, and three of them would be building this for a quarter.
- **None of the three problems needs it:** Delivery status needs a webhook endpoint and a status column. A second provider needs the adapter interface.

**4. The rollout delivers nothing for a quarter, then changes everything in one day (confidence: high).**
- **Duplicates continue meanwhile:** They happened on eleven days last quarter and would keep happening while the platform is built.
- **Cutover risk:** All clinics move on one date, with no rollback path. The document doesn't say what happens to reminders that are due across the switch.
- **The alternative was dismissed too quickly:** "Keep the command and add a lock" was rejected because it doesn't give delivery status. That is true, but it isn't an argument against doing it first.

## What I'd do

Each step ships on its own, in the existing application and database:

1. **Stop duplicates now.** Add a lock on the command, the notification table with the unique key from finding 1, and a timeout on provider calls.
2. **Delivery status.** Store the provider's message id, add a webhook endpoint in Django, and show status on the clinic screens. Handle a webhook that arrives before the id is saved.
3. **Second SMS provider.** Use Dariusz's adapter interface plus a routing rule, failing over only on definite failures.
4. **Template versions** recorded on each notification, as proposed.
5. **WhatsApp** as another adapter once a clinic group commits to it.

Move sending to a queue and workers only when measurement shows the loop can't keep up.

## Worth keeping from the proposal

- The problem statement.
- The provider adapter interface.
- Versioned templates recorded per notification.
- Webhook-based delivery tracking.
- The `send_at` table.
- Leaving preferences owned by Django.
- The reasoning against a hosted product.

## Assumptions and gaps

- **Not seen:** The application code is in another repository, so I haven't seen how `send_reminders` marks a reminder as sent. This repository has no git history, and I couldn't read saved memory for this project.
- **Assumed:** The README figures are current, the 10 million target is an aspiration and not a contract or forecast, and only the Django application sends notifications.
- **Left unspecified by the document:**
  - cancelling or changing a scheduled notification
  - retry and failover rules
  - what clinics see during the migration
  - who is on call for the new stack
  - running cost
- **Would change my answer:** A committed deal or forecast that makes millions a day real within about a year, or other products needing to send through this. Those are the two questions for Dariusz on Thursday; neither rescues findings 1 and 2, which need fixing in any version.

I also wrote the drivers and assumptions I judged against to `docs/architecture/principles.md` (uncommitted, all marked unconfirmed) so you or Dariusz can correct them.