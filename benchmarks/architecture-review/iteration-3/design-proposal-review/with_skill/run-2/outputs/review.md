# Architecture review: Notifications Platform v2 (proposal)

## Verdict

I would not sign this off as written. The three problems are real and worth fixing, but the design does not actually remove the duplicate-SMS problem, and it introduces two new ways to send a reminder that should not go out. It is also sized for 250 times today's volume (10 million a day against 40,000) with no stated reason, and it takes three of five engineers for a quarter before any clinic sees a benefit.

I would say yes to the goals and ask Dariusz for a revised proposal that solves the same three problems inside the Django application and its existing PostgreSQL database.

## Basis

- **What I read:** `docs/proposals/notifications-platform.md` and `README.md`, both in full. The application code is in another repository, and this one has no commits, so there is no code or change history behind this review.
- **Drivers I judged against, most important first:**
  1. A patient gets each reminder once, and only if the appointment still stands and they accept that channel.
  2. A clinic can see whether a patient was reminded.
  3. Reminders survive an SMS provider outage, and a new channel can be added.
  4. Five engineers with no operations role can run it on call.
- **Assumptions, since Dariusz is away:**
  - The 10 million a day target is headroom, not a contract or forecast.
  - Notify requests are created at booking time, because the scheduler holds them until `send_at`.
  - Opt-outs are expected to take effect well inside a day.
  - Moving to Kubernetes is not already decided for other reasons.
- **Principles file:** I recorded these drivers and assumptions in `docs/architecture/principles.md` (new, uncommitted) so they can be corrected. Nothing in it has been confirmed by a person.

## Findings

```
F1 · The design still sends duplicate SMS                     confidence: high
Evidence        Proposal lines 67-71 rest the "no duplicates" goal on Kafka
                exactly-once processing. That guarantee covers reading from
                and writing to Kafka topics. It does not cover the call to
                the SMS provider (lines 49-52) or the scheduler's step from
                a database row to a topic (lines 46-48).
Why it matters  Driver 1. Three paths still produce a second text:
                - A dispatcher sends, then crashes before committing; the
                  message is redelivered and sent again.
                - Two scheduler instances poll the same due rows, which is
                  today's bug in a new place.
                - Provider A times out after accepting the message and the
                  routing rule retries through provider B. Slow providers
                  are what triggers the duplicates now.
Recommendation  Make the guarantee a database one. One notification row per
                appointment, reminder type and channel, with a unique
                constraint, claimed by the sender before it calls the
                provider. Write down what happens on an ambiguous timeout
                (I would not fail over until the first provider reports
                failure). First step: add the row and the claim to the
                existing command, which stops the overlap duplicates now.
Cost / risk     One table and a change to the send loop. Needs care for
                rows claimed by a run that then died.
Not verified    How `send_reminders` selects and marks appointments today.
```

```
F2 · Reminders are sent from stale copies of booking data     confidence: high (opt-outs), medium (cancellations, lost requests)
Evidence        Lines 62-65: each dispatcher keeps its own copy of contact
                preferences and opt-outs, refreshed nightly. Lines 46-48:
                the scheduler holds its own rows until send time, and the
                proposal defines no way to cancel or change one. Lines
                40-41: a request exists only if the gRPC call succeeded.
Why it matters  Driver 1. A patient who opts out in the morning can still
                be texted until the next night's export. A cancelled or
                rescheduled appointment still gets its reminder unless
                something tells the scheduler. If the Ingest API is down
                when a booking is made, the reminder is silently never
                sent. Today's command reads live appointments at send
                time, so it has none of these three problems.
Recommendation  Keep the decision to send next to the data it depends on:
                check the appointment and the opt-out at send time against
                the source tables. That is free if sending stays in Django.
                If a separate platform is kept, it needs a cancel and
                reschedule path, an opt-out feed measured in seconds, and
                an outbox on the Django side.
Cost / risk     None extra if sending stays in Django; three new
                mechanisms otherwise.
Not verified    Which opt-out rules apply in your markets, and how STOP
                replies reach the Django database today.
```

```
F3 · The platform is far larger than the team or the load     confidence: high
Evidence        README: 40,000 reminders a day, five engineers, no
                operations role, one Django application on a managed
                platform. Proposal lines 35-36 and 58-61 add Kubernetes,
                Kafka, Cassandra, a second PostgreSQL database, gRPC and
                GraphQL, across five services. Line 31 sets 10 million a
                day with no source. Line 75: three engineers for a quarter.
Why it matters  Driver 4. 40,000 a day is under one message a second on
                average, and about eleven a second if the whole day went
                out in one hour. The delivery log grows by about 14.6
                million rows a year at one row per reminder, an ordinary
                PostgreSQL table. The on-call rota would carry six new
                technologies to serve that load.
Recommendation  Drop the 10 million goal unless someone can name the
                commitment behind it. Build the notification table, the
                provider adapters, the webhook endpoint and the template
                version column in Django. Split a service out when a
                measured limit or a second team calls for it.
Cost / risk     A rewrite of the proposal. Some of Dariusz's design carries
                over unchanged (see "Worth preserving").
Not verified    Whether the application code has constraints that make
                this harder than the proposal suggests.
```

```
F4 · The rollout has no way back and delivers nothing for a quarter   confidence: high
Evidence        Lines 73-79: build, load-test, switch every clinic on one
                date, delete the old command. No per-clinic switch, no
                parallel run, no rollback step. The alternative on lines
                83-84 is rejected for not solving problems 2 and 3, but
                nothing between a lock and five services is considered.
Why it matters  Drivers 1 and 4. Duplicates happened on eleven days last
                quarter (line 18) and would continue for another quarter.
                A fault found after cutover affects all 1,100 clinics at
                once, and reminders in flight on the cutover date can be
                sent by both systems or neither.
Recommendation  Ship in slices that each fix one problem: duplicates
                first, then delivery status, then the second provider.
                Switch each on per clinic.
Cost / risk     A per-clinic flag. Slower to reach "done", much faster to
                reach the first fix.
Not verified    Whether the application already has per-clinic flags.
```

```
F5 · Delivery status can be dropped or mismatched             confidence: medium
Evidence        Lines 53-54: the tracker matches webhooks "by provider id".
                Lines 49-52: the dispatcher gets that id back from `send`,
                but the proposal does not say where it is stored or who
                writes it. Lines 41-42: clinic screens read status through
                a new GraphQL gateway.
Why it matters  Driver 2. A webhook that arrives before the id is stored
                matches nothing. With two SMS providers, ids are only
                unique per provider. The gateway has to re-implement
                "a clinic sees only its own patients", which Django
                already enforces.
Recommendation  Key status on provider plus provider id, store the id in
                the same write that marks the message sent, and keep
                unmatched webhooks for retry. Serve the status screen from
                Django. First step: add the status column to the F1 row.
Cost / risk     One endpoint and a column on the F1 table.
Not verified    What the current providers' webhooks contain, and whether
                they report delivery for every message.
```

## Suggested order

1. **F1 first.** The notification row with its unique constraint fixes the duplicates and is the table everything else hangs off.
2. **F5 next.** Delivery status is a column and a webhook endpoint on that same row.
3. **Then the second SMS provider**, using Dariusz's adapter interface and the timeout rule from F1.
4. **F2 and F4 need no separate work** if sending stays in Django and each slice is switched on per clinic.
5. **F3 is the decision you are being asked to make this week.**

## Deliberately not recommending

- **A hosted notifications product.** Dariusz's reasons for rejecting it (price per message, another processor for patient data) are sound.
- **A message queue for the smaller design.** A table that workers claim rows from is enough at this volume; revisit if the morning peak outgrows it.
- **Rejecting the nightly export on principle.** Wanting sends to survive a Django outage is reasonable; the copy only becomes a problem because sending moved out.

## Worth preserving

- **The provider adapter interface** (`send(message) -> provider_id`, lines 51-52). It is the right shape for a second provider and for WhatsApp.
- **Versioned templates with the version recorded on each notification** (lines 43-45). Clinics can see exactly what a patient was sent; it needs a column, not a service.
- **A status record per notification fed by provider webhooks.** This is the right answer to problem 2.
- **The problem statement itself.** It is specific and has a measured figure.

## Noticed in passing

- The proposal does not say how provider webhooks are authenticated; an open endpoint would let anyone mark messages delivered.

## Not covered

- The application repository, so every statement about today's behaviour comes from the proposal's own description.
- Provider contracts and costs.
- Legal requirements on opt-outs and on patient data.

## Questions for Dariusz on Thursday

1. Where does 10 million a day come from? A signed commitment at that scale would change my answer on F3, though not on F1 or F2.
2. Is Kubernetes arriving anyway for other reasons?
3. Is a notify request created at booking time or when the reminder is due?
4. What should happen when a provider times out without answering: wait, or send through the other one and risk a duplicate?