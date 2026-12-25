**Verdict: I would not sign this off as written.** The problems are real and several of the design ideas are good, but the architecture is sized for a company 250 times bigger than Tessera, and it doesn't actually fix the duplicate problem it leads with. I'd say yes to the goals and ask for a smaller version built inside the Django application.

I worked only from the proposal and the README; the application code is in another repository, so I haven't seen `send_reminders` itself.

## Why not

1. **The scale target has no basis in the document.** You send about 40,000 reminders a day; the goal is 10 million. Even if today's whole volume went out in one hour, that's about 11 messages a second. Kafka, Cassandra and five services are all justified by that one goal, and nothing in the problem statement calls for it.

2. **The duplicate fix doesn't hold.** Kafka's exactly-once guarantee covers messages moving between Kafka topics, not calls to an SMS provider. If a dispatcher sends a text and crashes or times out before recording it, the message is sent again. The scheduler also polls a table for due rows, which is the same pattern that causes today's overlap, and the proposal doesn't say how it prevents two polls picking up the same row.

3. **Opt-outs go stale for up to a day.** Dispatchers work from a nightly copy of contact preferences, so a patient who opts out in the morning can still be texted that day. That's a regression from today and likely a compliance problem, depending on your jurisdiction.

4. **Cancelled and rescheduled appointments aren't covered.** Today the command reads appointments at send time. Once reminders are copied into a separate schedule, something has to cancel or move them when the appointment changes, and the proposal doesn't mention it.

5. **The operating cost falls on a team of five with no ops role.** Three engineers for a quarter is 60% of engineering. Afterwards the on-call rotation owns Kubernetes, Kafka, Cassandra, a second PostgreSQL database, gRPC and a GraphQL gateway, none of which you run today.

6. **The rollout is all-or-nothing.** All clinics cut over on one date, then the old command is deleted, with no pilot, parallel run or way back. Patients also keep getting duplicate texts for the whole quarter of building.

7. **The alternative that matters is missing.** "Keep the command and add a lock" is dismissed because it doesn't give delivery status or a second provider. Building those inside Django wasn't considered.

## What I'd do instead

Keep the good parts of the design — the provider adapter interface, versioned templates, webhook-based delivery tracking and a `send_at` table — and build them in the existing application and database:

1. **Now, in days:** stop the duplicates. Add a lock so runs can't overlap, plus a record per reminder with a unique constraint, claimed before the send, and a timeout on provider calls.
2. **Next, in weeks:** add a notifications table holding status, provider message id and template version, a webhook endpoint for delivery receipts, and a clinic-facing status screen as ordinary Django views. At roughly 15 million rows a year, PostgreSQL handles the log comfortably.
3. **Then:** add the adapter interface and a second SMS provider with a routing rule. Decide explicitly what happens when the first provider times out, because failing over can itself send a duplicate.
4. **Later, if needed:** WhatsApp as another adapter, and a job queue if the morning peak outgrows the scheduled command.

Each step ships on its own and can be rolled out clinic by clinic.

## Questions for Dariusz on Thursday

- Where does 10 million a day come from? A signed contract or acquisition at that scale would change my answer on the infrastructure, though not on points 2–4 and 6.
- What happens when a provider call times out: retry and risk a duplicate, or skip and risk a missed reminder?
- How do appointment changes and opt-outs reach a notification that's already scheduled?
- What would the in-Django version cost, by his estimate?