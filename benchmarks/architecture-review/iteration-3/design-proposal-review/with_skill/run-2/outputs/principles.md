# Architecture principles: Tessera

Maintained by architecture-review. Edit freely; later reviews read this first.

Nothing here has been confirmed by a person yet. Entries are either stated in
a repo document or assumed by the reviewer on 2026-12-25, and are labelled.

## Context
Appointment booking for independent clinics, with SMS and email reminders.
About 1,100 clinics and 40,000 reminders a day, with a morning peak. Five
engineers, no dedicated operations role, shared on-call. One Django
application on one PostgreSQL database on a managed platform; background work
runs as scheduled management commands. (stated, `README.md`)

## Drivers (most important first)
1. A patient gets each reminder once, and only if the appointment still
   stands and they accept that channel. (stated in part: "no duplicate
   reminders", `docs/proposals/notifications-platform.md`; the cancellation
   and opt-out half is assumed)
2. A clinic can see whether a patient was reminded. (stated, same proposal)
3. Reminders keep going when one SMS provider is down, and a new channel such
   as WhatsApp can be added without rewriting the sender. (stated, same
   proposal)
4. Five engineers with no operations role can run it on call. (assumed from
   `README.md`)

## Principles
- New infrastructure has to be justified by a measured need or a named
  commitment, not by a target volume. (assumed)

## Accepted trade-offs
- None recorded.

## Not worth reviewing
- None recorded.

## Open questions
- Where does the 10 million a day target come from: a contract, a forecast,
  or headroom? (assumed: headroom, no commitment behind it)
- Does a notify request get created at booking time or when the reminder is
  due? (assumed: at booking time, since the scheduler holds it until
  `send_at`)
- Which jurisdictions' rules on SMS opt-outs apply? (assumed: opt-outs must
  take effect well inside a day)
- Is moving off the managed platform to Kubernetes already decided for other
  reasons? (assumed: no)
