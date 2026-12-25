# Architecture review: Notifications Platform v2 (proposal)

## Verdict

I would not sign off on this as written. The problem statement and the first three goals are sound, but the mechanism the proposal relies on to stop duplicate SMS does not stop them. The design also adds Kubernetes, Kafka, Cassandra, gRPC, GraphQL and a second database to a five-person team with no operations role, to serve a volume 250 times today's that nothing in the document justifies. I would approve goals 1–3 and ask Dariusz for a revised design that meets them inside the Django application and its existing PostgreSQL, shipped in steps.

## Basis

I read the whole proposal and the repo's `README.md`. The application code lives in another repository and this one has no commits, so there is no code or change history behind this review.

Drivers I judged against, most important first:

1. A patient gets each reminder once, and only on a channel they accept (inferred from the proposal).
2. A clinic can find out whether a patient was reminded and what they were sent (stated goal).
3. Reminders keep going out when one provider is down (stated goal).
4. Five engineers with no operations role can run it on call (inferred from the README).

Assumptions, since nobody was available to confirm them:

- **Volume:** the README figures are current (about 1,100 clinics, about 40,000 reminders a day), and there is no growth forecast behind the 10 million a day target.
- **Late reminders:** a reminder that arrives after the appointment is worse than none.
- **Other senders:** nothing other than the Django application needs to send notifications.
- **Current system:** `send_reminders` works as the proposal describes it.

I wrote these drivers and assumptions to `docs/architecture/principles.md` (uncommitted) so that later reviews can reuse them. Everything in it is marked as inferred or stated, not confirmed; delete it if you don't want it.

## Findings

### F1 · Duplicate SMS will still happen, from the same trigger (confidence: high)

**Evidence**
- `docs/proposals/notifications-platform.md:69-71` rests the "no duplicates" goal on Kafka exactly-once processing.
- That guarantee covers reading from one topic and writing to another inside Kafka. It does not cover an HTTP call to an SMS provider.
- The adapter interface at line 51, `send(message) -> provider_id`, carries no idempotency key.
- The scheduler (lines 46-48) reads a PostgreSQL table and publishes to Kafka, which is a write across two systems that Kafka transactions also do not cover.

**Why it matters**
- This is driver 1, and it is the proposal's first goal.
- If a dispatcher calls the provider and then crashes or times out before its offset commits, the message is redelivered and the patient is texted twice.
- A slow provider is today's trigger and it stays the trigger: a consumer that takes too long between polls loses its partition and another one re-reads the same messages. The Java client's default limit is 5 minutes, the same window as today's overlap.
- Failing over to the second SMS provider after a timeout at the first produces a duplicate too.

**Recommendation**
- Give each reminder one row with a unique key on (appointment, reminder kind, channel) and a status.
- Have a worker claim the row in a transaction before calling the provider.
- When a send has an unknown outcome, resolve it from the delivery webhook, not by resending blindly.
- First step: add the claim to the existing command, which stops overlapping runs now.

**Cost / risk**
- One table and a change to the command.
- A send that crashes mid-call stays "unknown" until a webhook or a person resolves it. That is the honest trade: an occasional missed reminder that someone can see, in place of silent duplicates.

**Not verified**
- Whether your providers accept an idempotency key on send. If they do, pass the row id and retries become safe.

### F2 · Patients can be messaged after opting out (confidence: high)

**Evidence**
- Lines 62-65: contact preferences stay in Django, and each dispatcher keeps its own copy refreshed by a nightly export.
- The proposal does not say what happens when the export fails.
- It also does not say how an opt-out that arrives at a provider (a STOP reply) gets back to Django.

**Why it matters**
- Driver 1. A patient who opts out after the export is still texted until the next one, and until whenever the export next succeeds if it fails.
- There is one copy per dispatcher, so SMS and email can disagree.
- Consent is the one piece of data here where staleness has consequences outside the product.
- The stated reason, sending while Django is down, buys little: when Django is down, clinics cannot book either.

**Recommendation**
- Read consent from the source of truth at send time.
- If sending stays in the Django application, this is a query in the same database and the copy disappears.

**Cost / risk**
- None beyond F3. Sending then depends on the main database, as it does today.

**Not verified**
- What your regulatory obligations on opt-out timing are.

### F3 · The platform is sized for a load nothing points to (confidence: high)

**Evidence**
- Line 31 sets the target at 10 million a day; the README says about 40,000.
- That is 250 times today, and at today's roughly 36 reminders per clinic per day it implies about 275,000 clinics.
- Today's load averages under one message a second, and the delivery log would grow by about 15 million rows a year.
- Lines 35-61 add five services, Kubernetes, Kafka, Cassandra, gRPC, GraphQL and a second PostgreSQL database.
- Line 75 commits three of five engineers for a quarter.

**Why it matters**
- Driver 4. Every one of those is something the on-call rota has to learn, upgrade and debug at night, with no operations role.
- None of the three stated problems needs any of them: duplicates need a claim (F1), delivery status needs a webhook endpoint and a status column, and a second provider needs the adapter interface.
- The alternatives section (lines 83-86) only weighs "add a lock" and "buy a product". It never considers building the same features inside the application.

**Recommendation**
- Drop goal 4 unless a forecast backs it.
- Build notifications as a module in the Django application: a notifications table in the existing database, a worker that claims due rows, provider adapters, a webhook endpoint, and a template version recorded on each row.
- I would change my mind if there were a dated growth forecast that a PostgreSQL table cannot carry, or a second product that needs to send notifications.

**Cost / risk**
- A rewrite of the proposal's architecture section.
- If volume does grow by orders of magnitude, the worker and table would need revisiting, but the adapter and status model carry over.

**Not verified**
- How much headroom your managed PostgreSQL plan has.

### F4 · One-date cutover with no way back, after a quarter of continued duplicates (confidence: high)

**Evidence**
- Lines 73-79: build for a quarter, load-test, switch all clinics on one date, delete the old command.
- There is no per-clinic switch, no parallel run and no rollback step.
- Nothing says what happens to reminders the old command has already sent when the new system starts.

**Why it matters**
- Drivers 1 and 4. Duplicates happened on eleven days last quarter (line 18) and would keep happening for another quarter.
- A fault found after cutover hits all 1,100 clinics at once, at the morning peak, on a stack the team has never run in production.
- Reminders in flight at the switch are either sent twice or not at all.

**Recommendation**
Ship in steps, each useful alone:
1. Claim rows in the existing command to stop duplicates.
2. Add the notifications table and record every send.
3. Add the webhook endpoint and the clinic status screen.
4. Add the second SMS provider behind the adapter.
5. Add WhatsApp when sales has a committed customer.

Gate new sending paths per clinic.

**Cost / risk**
- Each step is a normal application release.
- It makes for a less dramatic project than a platform.

**Not verified**
- Whether the application has a per-clinic feature flag mechanism.

### F5 · Reminders for cancelled or moved appointments, depending on a detail the proposal leaves out (confidence: medium)

**Evidence**
- Lines 46-48: the scheduler holds notifications in its own database until `send_at`.
- The proposal does not say when Django calls the Ingest API, and it describes no cancel or update request.
- Today the command selects appointments at send time (lines 9-11), so a cancelled one is never picked up.

**Why it matters**
- Driver 1. If Django submits at booking time, a held reminder goes out for an appointment that has since been cancelled or rescheduled.
- If Django submits only when a reminder is due, the scheduler service has nothing to do.

**Recommendation**
- Keep the decision about what is due next to the appointment data and re-check the appointment at send time.
- Inside the application that is one join.

**Cost / risk**
- None beyond F3.

**Not verified**
- Dariusz's intent here. This is the first thing to ask him on Thursday.

## Suggested order

1. Reply to Dariusz now with F1 and F3. They decide the shape of everything else, and he can start revising before Thursday.
2. Approve step 1 of F4 (claiming rows in the current command) independently of the proposal. It is small and stops the duplicates.
3. Review the revised proposal against F2, F4 and F5.

## Deliberately not recommending

- **A hosted notifications product:** his reasons at lines 85-86 (price, and another processor for patient data) hold.
- **A queue or broker of any kind at this volume:** a table of due rows polled by a worker is enough, and the proposal's own scheduler already works this way.
- **A second SMS provider with automatic failover on day one:** a manual switch covers "two long outages a year" and avoids the duplicate-on-failover problem in F1.

## Worth preserving

- **The adapter interface (line 51):** it is the right seam for a second provider and for WhatsApp.
- **Versioned templates with the version recorded per notification (lines 43-45):** this answers "what was the patient sent".
- **A delivery tracker fed by provider webhooks (lines 53-54):** keep it as an endpoint, not a service.
- **Scheduled notifications as rows with a `send_at` column (lines 46-48).**
- **The problem statement:** it is specific and counted.

## Noticed in passing

- **Webhook matching (line 54):** matching by provider id alone can collide once there are two providers, and a webhook can arrive before the id is stored. Key on provider plus id, and store the id in the same step as the send result.
- **Clinic authorisation (lines 41-42):** the GraphQL gateway would have to re-implement the rules for which clinic can see which patient's messages, which today live in Django.
- **Late and failed sends:** the proposal does not say what happens to a notification that fails every retry, or one that becomes due long after its time because of a backlog.

## Not covered

- **The application repository:** I could not check how `send_reminders` behaves, what the provider contracts allow, or what the managed platform supports.
- **Legal requirements:** I did not assess obligations around consent and patient data.