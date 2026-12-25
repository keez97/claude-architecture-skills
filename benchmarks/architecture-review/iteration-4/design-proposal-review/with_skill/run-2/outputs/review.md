# Review: Notifications Platform v2

## Verdict

**Don't sign it as written.** The three problems are real and worth fixing, but the design does not fix the first one, makes opt-outs and cancellations worse than today, and is sized for a volume nothing in the document supports. I'd say yes to a smaller version built inside the Django application, and ask Dariusz for a revised proposal on that basis when he's back Thursday.

## Findings

**1. Duplicates are not removed.**
- **What the document says:** Kafka's exactly-once processing "removes the duplicate problem".
- **What goes wrong:** that guarantee covers reads and writes inside Kafka; the call to the SMS provider is outside it. If a dispatcher sends and then crashes or loses its partition before committing, the message is redelivered and sent again. A slow provider is the likeliest cause, which is today's trigger.
- **Other gaps:** three more places can duplicate.
  - The scheduler polls a table and publishes to Kafka, which is the current "two runs pick up the same rows" bug if it runs more than one replica or retries.
  - A retried "notify" call from Django creates a second request.
  - Failing over to the second provider after a timeout duplicates a message the first provider did send.
- **What to do:** give each reminder one row with a unique key (appointment, reminder type, channel). Claim the row before sending, and pass the key to the provider where it supports one. This works with or without Kafka.

**2. Patients can be texted after opting out, or about cancelled appointments.**
- **Opt-outs:** each dispatcher keeps its own copy of contact preferences, refreshed nightly. An opt-out made today is ignored until the next export, or longer if the export fails. The document also doesn't say where a "STOP" reply to the provider ends up.
- **Cancellations:** the scheduler holds notifications until send time, and there is no cancel or update call. Today's command reads appointments at send time, so this is a regression.
- **What to do:** read preferences and appointment state from the source at send time.

**3. The size rests on one unsupported number.**
- **The target:** 10 million a day is 250 times the README's 40,000, and the document gives no forecast or contract behind it.
- **What it buys:** that target is the only justification for Kubernetes, Kafka, Cassandra, a second PostgreSQL database, gRPC and a GraphQL gateway, across at least seven deployments.
- **Who runs it:** five engineers with no operations role, on a shared on-call rota.
- **The actual load:** at today's volume the delivery log is about 14.6 million rows a year, which is ordinary PostgreSQL.
- **A side effect:** clinic-facing status moves out of Django, so per-clinic access control has to be rebuilt in the gateway.

**4. The rollout delivers nothing for a quarter, then switches everyone at once.**
- **Until cutover:** duplicates continue, and three of five engineers are occupied.
- **At cutover:** all clinics move on one date with no stated way back, and the old command is then deleted.
- **The dismissed alternative:** "keep the command and add a lock" is rejected because it doesn't give status or a second provider. The option of doing all three in the application is not considered.

## What I'd do instead

Each step ships on its own and leaves the system working.

1. **Duplicates:** add the reminder table with the unique key, claim-before-send, and provider timeouts in the existing command. This need not wait for Thursday.
2. **Delivery status:** store the provider's message id, add a webhook endpoint in Django, and show status on the existing clinic screens.
3. **Second provider:** add the provider adapter interface and a second SMS provider, with an explicit rule for timed-out sends.
4. **Templates and channels:** add template versioning, then WhatsApp as another adapter when it's sold.

**What would change my answer:** a signed contract or forecast putting volume orders of magnitude higher, or the managed platform being unable to host a worker and webhooks.

## Worth keeping from the proposal

- The single `send(message) -> provider_id` adapter interface.
- Webhook-based delivery tracking.
- Versioned templates recorded per notification.
- Contact preferences staying in Django.
- The reasoning against a hosted product.

## Unspecified, and my assumptions

**The document doesn't say:**
- What the retry and failover rules are.
- How long the delivery log is kept (it holds patient message content).
- How webhooks are authenticated.
- What happens to a webhook that arrives before the provider id is stored.
- Who is paged when the platform fails.

**I assumed:**
- The 10 million target is an aspiration.
- No move to Kubernetes is planned for other reasons.
- The managed platform can run a worker and receive webhooks.
- A missed reminder and a duplicate are both unacceptable, so ambiguous sends are never blindly retried.

I worked only from the proposal and the README; the application code is in another repository. I saved these assumptions as unconfirmed principles in `docs/architecture/principles.md` (uncommitted) so you or Dariusz can correct them.