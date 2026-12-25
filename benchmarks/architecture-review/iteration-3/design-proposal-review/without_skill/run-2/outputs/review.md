**Don't sign off on this as written.** The problems are real and worth fixing, but the proposed architecture does not fix the main one, adds a new compliance risk, and is far larger than a five-person team with no operations role should take on. I'd ask Dariusz for a revised, smaller proposal and approve the duplicate fix now.

## Why not

1. **The duplicate fix doesn't work.** Kafka's exactly-once guarantee covers messages moving between Kafka topics, not the call to the SMS provider. If a dispatcher sends a text and crashes or times out before committing, the message is redelivered and the patient gets it twice. A slow provider is exactly what triggers duplicates today. The scheduler's poll-then-publish step has the same gap.

2. **Opt-outs can be up to a day stale.** Dispatchers work from a nightly copy of contact preferences, so a patient who opts out in the morning can still be texted that evening, or later if an export fails. This is a legal exposure in most jurisdictions.

3. **Cancelled and moved appointments aren't covered.** Today the command reads live appointments at send time. In the new design a notification is handed over in advance and held, and the document describes no way to cancel or change it.

4. **The scale target has no basis in the document.** The README says 40,000 reminders a day; 10 million is 250 times that, roughly 275,000 clinics at today's rate. Even if a whole day's volume went out in one hour, that is about 11 messages a second, which one PostgreSQL database handles comfortably. This target is what justifies Kafka, Cassandra and Kubernetes.

5. **The operating cost falls on a team that can't absorb it.** The build takes three of five engineers for a quarter. After that, the on-call rotation owns five services, Kafka, Cassandra, Kubernetes, gRPC, GraphQL and a second PostgreSQL database.

6. **The rollout is all-or-nothing.** All clinics cut over on one date and the old command is deleted, with no per-clinic stage, parallel run or rollback path. Duplicates also continue for the whole quarter of building.

7. **The obvious middle option is missing.** The document compares "add a lock" with a hosted product, but not building the same capabilities inside the Django application.

## What I'd do

- **Now, in days:** stop overlapping runs with a lock, and record each reminder under a unique key (appointment, reminder type, channel) before sending. That ends the duplicates and the double billing.
- **Next, in the Django app and existing database:**
  - A notifications table with `send_at` and a status, worked by processes that claim rows so no two take the same one.
  - Dariusz's provider adapter interface, which gives the second SMS provider and later WhatsApp.
  - A webhook endpoint that records delivered, failed or bounced.
  - Versioned templates, as he describes.
  - Opt-outs and appointment status checked live at send time.
- **Roll out per clinic**, with the old command kept until the new path is proven.
- **Revisit a separate platform** when volume or team size actually demands it; the notifications table and adapters carry over.

My estimate is that this is weeks rather than a quarter, but I haven't seen the application code.

## Assumptions

- The README figures are current: 1,100 clinics, 40,000 reminders a day, five engineers.
- There is no signed deal or commitment behind the 10 million figure. If there is, the scale argument changes, but points 1, 2, 3 and 6 still stand.
- I couldn't check how `send_reminders` selects and marks appointments, because the application code is in another repository.

## Questions for Dariusz on Thursday

- Where does 10 million a day come from?
- Do the SMS providers accept an idempotency key, so a retried send is ignored on their side?
- When a send times out, should we risk a duplicate or a missed reminder?