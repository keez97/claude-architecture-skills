# Architecture principles: Tessera

Maintained by architecture-review. Edit freely; later reviews read this first.

Nothing here has been confirmed by a person yet. Entries are marked "stated"
(written in this repo) or "inferred" (a reviewer's reading of it), written
during the review of `docs/proposals/notifications-platform.md` on 2026-12-25.

## Context
Appointment booking for about 1,100 independent clinics, with around 40,000
SMS and email reminders a day and a morning peak. Five engineers, no dedicated
operations role, shared on-call. One Django application on one PostgreSQL
database on a managed platform; background work runs as scheduled management
commands. (stated, `README.md`)

## Drivers (most important first)
1. A patient gets each reminder once, and only on a channel they accept.
   (inferred from the duplicate-SMS problem and the contact-preferences section
   of the notifications proposal)
2. A clinic can find out whether a patient was reminded and what they were
   sent. (stated as a goal in the notifications proposal)
3. Reminders keep going out when one provider is down. (stated as a goal in the
   notifications proposal)
4. Five engineers with no operations role can run the system on call.
   (inferred from `README.md`)

## Principles
- New moving parts (a datastore, a runtime, a protocol) need a named driver
  that the current stack cannot meet. (inferred from team size and the current
  single-application setup)

## Accepted trade-offs
- None recorded.

## Not worth reviewing
- None recorded.

## Open questions
- Is there a growth forecast behind "10 million notifications a day"?
  (assumed no; the proposal gives none)
- When a reminder cannot be sent on time, is a late reminder better than none?
  (assumed a reminder after the appointment is worse than none)
- Do the SMS providers accept an idempotency key on send? (not known)
- Will anything other than the Django application need to send notifications?
  (assumed no)
